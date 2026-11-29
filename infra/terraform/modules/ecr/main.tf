# =================================================================================================
# ECR module - private container registries (one repository per deployable image)
#
#   * scan_on_push           : basic vulnerability scan for every pushed image
#   * IMMUTABLE tags         : an image tag can never be overwritten - the git SHA used as the tag
#                              always identifies exactly one image (supply-chain hygiene + safe rollbacks)
#   * encryption             : AES256 by default, KMS when var.kms_key_arn is set
#   * lifecycle              : untagged images expire after 7 days, only the newest 20 images are kept
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

resource "aws_ecr_repository" "this" {
  for_each = toset(var.repository_names)

  name                 = "${var.repository_prefix}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.force_delete # lets `terraform destroy` remove repositories that still hold images

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = var.kms_key_arn == null ? "AES256" : "KMS"
    kms_key         = var.kms_key_arn
  }

  tags = merge(var.tags, { Name = "${var.repository_prefix}/${each.key}" })
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each = aws_ecr_repository.this

  repository = each.value.name

  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Expire untagged images after ${var.untagged_expire_days} days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = var.untagged_expire_days
        }
        action = { type = "expire" }
      },
      {
        # The "any" rule must have the highest rulePriority number (evaluated last).
        rulePriority = 2
        description  = "Keep only the last ${var.image_retention_count} images"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = var.image_retention_count
        }
        action = { type = "expire" }
      },
    ]
  })
}

# The Lambda service pulls the container image of the partner-event-processor function. For a
# repository in the same account an explicit repository policy for the Lambda principal makes that
# work even when the function is created by a role without ECR permissions (e.g. a CI deploy role).
data "aws_iam_policy_document" "lambda_pull" {
  statement {
    sid    = "LambdaECRImageRetrieval"
    effect = "Allow"
    actions = [
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
    ]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }

    condition {
      test     = "StringLike"
      variable = "aws:sourceArn"
      values   = ["arn:aws:lambda:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:function:*"]
    }
  }
}

resource "aws_ecr_repository_policy" "lambda_pull" {
  for_each = toset(var.lambda_pull_repositories)

  repository = aws_ecr_repository.this[each.key].name
  policy     = data.aws_iam_policy_document.lambda_pull.json
}
