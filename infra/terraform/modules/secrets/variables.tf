variable "secret_prefix" {
  description = "Path prefix of all secrets, e.g. \"habitloop/dev\"."
  type        = string
}

variable "db_users" {
  description = "Database-per-service roles: service key => PostgreSQL role name."
  type        = map(string)
  default = {
    user        = "user_svc"
    activity    = "activity_svc"
    challenge   = "challenge_svc"
    integration = "integration_svc"
  }
}

variable "recovery_window_in_days" {
  description = "Days a deleted secret stays recoverable (0 = delete immediately, handy for dev destroy/re-create cycles; 7-30 for production)."
  type        = number
  default     = 0
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}
