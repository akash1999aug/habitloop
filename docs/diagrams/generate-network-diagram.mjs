#!/usr/bin/env node
/**
 * Generates docs/diagrams/network-architecture.drawio (open with app.diagrams.net / draw.io desktop).
 *   node docs/diagrams/generate-network-diagram.mjs
 * Uses the official draw.io AWS 2021 icon set (mxgraph.aws4.*).
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cells = [];
let seq = 0;

const GROUP = 'outlineConnect=0;gradientColor=none;html=1;whiteSpace=wrap;fontSize=13;fontStyle=1;container=1;pointerEvents=0;collapsible=0;recursiveResize=0;shape=mxgraph.aws4.group;verticalAlign=top;align=left;spacingLeft=30;dashed=0;';
const groups = {
  cloud: `${GROUP}grIcon=mxgraph.aws4.group_aws_cloud_alt;strokeColor=#232F3E;fillColor=none;fontColor=#232F3E;`,
  region: `${GROUP}grIcon=mxgraph.aws4.group_region;strokeColor=#00A4A6;fillColor=none;fontColor=#147EBA;dashed=1;`,
  vpc: `${GROUP}grIcon=mxgraph.aws4.group_vpc2;strokeColor=#8C4FFF;fillColor=none;fontColor=#8C4FFF;`,
  publicSubnet: `${GROUP}grIcon=mxgraph.aws4.group_security_group;grStroke=0;strokeColor=#7AA116;fillColor=#F2F6E8;fontColor=#248814;`,
  privateSubnet: `${GROUP}grIcon=mxgraph.aws4.group_security_group;grStroke=0;strokeColor=#00A4A6;fillColor=#E6F6F7;fontColor=#147EBA;`,
  dataSubnet: `${GROUP}grIcon=mxgraph.aws4.group_security_group;grStroke=0;strokeColor=#C925D1;fillColor=#F9EAFB;fontColor=#8E1E9C;`,
  cluster: `rounded=1;whiteSpace=wrap;html=1;fillColor=#FFF4E5;strokeColor=#ED7100;dashed=1;verticalAlign=top;align=left;spacingLeft=10;spacingTop=4;fontStyle=1;fontSize=12;fontColor=#C25E00;container=1;`,
};
const COLORS = { network: '#8C4FFF', compute: '#ED7100', database: '#C925D1', integration: '#E7157B', storage: '#7AA116', security: '#DD344C', management: '#E7157B', general: '#232F3E' };

function icon(id, label, resIcon, category, x, y, size = 60, labelRight = false) {
  const labelPos = labelRight
    ? 'labelPosition=right;verticalLabelPosition=middle;align=left;verticalAlign=middle;spacingLeft=4;'
    : 'verticalLabelPosition=bottom;verticalAlign=top;align=center;';
  const style = `sketch=0;points=[[0,0,0],[0.25,0,0],[0.5,0,0],[0.75,0,0],[1,0,0],[0,1,0],[0.25,1,0],[0.5,1,0],[0.75,1,0],[1,1,0],[0,0.25,0],[0,0.5,0],[0,0.75,0],[1,0.25,0],[1,0.5,0],[1,0.75,0]];outlineConnect=0;fontColor=#232F3E;fillColor=${COLORS[category]};strokeColor=#ffffff;dashed=0;${labelPos}html=1;fontSize=11;fontStyle=0;aspect=fixed;shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.${resIcon};`;
  // html=1 labels need <br> for line breaks
  cells.push(`<mxCell id="${id}" value="${esc(label.split('\n').join('<br>'))}" style="${style}" vertex="1" parent="1"><mxGeometry x="${x}" y="${y}" width="${size}" height="${size}" as="geometry"/></mxCell>`);
}
function shape(id, label, x, y, w, h, style, parent = '1') {
  cells.push(`<mxCell id="${id}" value="${esc(label)}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`);
}
function group(id, label, x, y, w, h, style) {
  shape(id, label, x, y, w, h, style);
}
function box(id, label, x, y, w, h, fill = '#ffffff', stroke = '#ED7100', fontColor = '#232F3E') {
  shape(id, label, x, y, w, h, `rounded=1;whiteSpace=wrap;html=1;fillColor=${fill};strokeColor=${stroke};fontColor=${fontColor};fontSize=11;arcSize=12;`);
}
function note(id, text, x, y, w, h, color = '#4B5563', size = 10) {
  shape(id, text, x, y, w, h, `text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize=${size};fontColor=${color};`);
}
function edge(source, target, label = '', { color = '#232F3E', dashed = false, exit, entry, width = 1.5, waypoints = [] } = {}) {
  const id = `e${++seq}`;
  let style = `edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;html=1;endArrow=block;endFill=1;strokeColor=${color};strokeWidth=${width};fontSize=10;fontColor=${color};labelBackgroundColor=#ffffff;`;
  if (dashed) style += 'dashed=1;';
  if (exit) style += `exitX=${exit[0]};exitY=${exit[1]};exitDx=0;exitDy=0;`;
  if (entry) style += `entryX=${entry[0]};entryY=${entry[1]};entryDx=0;entryDy=0;`;
  const pts = waypoints.length ? `<Array as="points">${waypoints.map(([x, y]) => `<mxPoint x="${x}" y="${y}"/>`).join('')}</Array>` : '';
  cells.push(`<mxCell id="${id}" value="${esc(label)}" style="${style}" edge="1" parent="1" source="${source}" target="${target}"><mxGeometry relative="1" as="geometry">${pts}</mxGeometry></mxCell>`);
}

// ---- title & legend ----------------------------------------------------------------------------
shape('title', 'HabitLoop - AWS network architecture (us-east-1, 2 Availability Zones)', 20, 10, 900, 30, 'text;html=1;fontSize=20;fontStyle=1;fontColor=#232F3E;align=left;');
note('subtitle', 'Numbers = end-to-end flow from the case study: (1) sign-up/habits (2) challenges & device linking (3) webhook stored in RDS (4) EventBridge -> Lambda validates/enriches/normalises (5) activity logs (6) analytics -> DynamoDB (7) recommendations (8) CloudWatch observability', 20, 40, 1640, 30, '#4B5563', 11);

// ---- outside AWS -------------------------------------------------------------------------------
icon('users', 'Users\n(browser)', 'users', 'general', 50, 170, 56);
icon('partners', 'Wearables &\npartner apps', 'mobile_client', 'general', 50, 400, 56);
box('github', '<b>GitHub Actions</b><br>CI: build · test · scan<br>CD (OIDC role): push images to ECR, terraform apply, sync assets to S3', 20, 920, 160, 104, '#F3F4F6', '#6B7280');

// ---- AWS cloud ---------------------------------------------------------------------------------
group('cloud', 'AWS Cloud', 200, 80, 1470, 1000, groups.cloud);
icon('cloudfront', 'Amazon CloudFront\nHTTPS + security\nheaders', 'cloudfront', 'network', 240, 160);
icon('s3', 'Amazon S3 (private)\nstatic assets\n/_app/immutable/*', 's3', 'storage', 240, 400);
note('oac', 'Origin Access Control:\nbucket readable only by\nthis distribution', 230, 545, 150, 50);

group('region', 'Region us-east-1', 410, 110, 1240, 950, groups.region);

// VPC with three tiers
group('vpc', 'VPC 10.20.0.0/16 · public / application / data segments · NACL per tier', 430, 150, 820, 890, groups.vpc);
icon('igw', 'Internet Gateway', 'internet_gateway', 'network', 1060, 100, 44, true);

group('pub', 'Public subnets  10.20.0.0/24 (AZ-a) · 10.20.1.0/24 (AZ-b)', 450, 200, 780, 170, groups.publicSubnet);
icon('alb', 'Application Load\nBalancer (path rules)', 'elastic_load_balancing', 'network', 520, 240);
icon('nat', 'NAT Gateway\n(app-tier egress)', 'nat_gateway', 'network', 1040, 240);
note('albsg', 'alb-sg: port 80 or 443 (one listener) only from the CloudFront origin-facing prefix list + X-Origin-Verify header check, so nothing else can reach the ALB', 660, 245, 280, 70, '#248814');

group('app', 'Private application subnets  10.20.10.0/24 · 10.20.11.0/24', 450, 390, 780, 400, groups.privateSubnet);
group('ecs', 'Amazon ECS on Fargate - cluster habitloop (Container Insights, auto scaling)  ·  ECS Service Connect namespace habitloop.local', 470, 430, 740, 300, groups.cluster);
const svc = [
  ['web', 'web :3000\nSvelteKit SSR + form actions\n(BFF, SSE proxy)'],
  ['user', 'user-service :3001\nauth (RS256/JWKS), tenants'],
  ['activity', 'activity-service :3002\nhabits, schedules, logs'],
  ['challenge', 'challenge-service :3003\nchallenges, invites, feed'],
  ['integration', 'integration-service :3004\nwebhooks, connections'],
  ['analytics', 'analytics-service :3005\ntrends, streaks, cohorts'],
  ['recommendation', 'recommendation-service :3006\ntiming & frequency'],
];
svc.forEach(([id, label], i) => {
  const col = i % 4;
  const row = Math.floor(i / 4);
  box(id, label.replace(/\n/g, '<br>'), 490 + col * 178, 470 + row * 120, 165, 92, '#FFFFFF', '#ED7100');
});
note('appnote', 'app-sg: service ports only from alb-sg + intra-service (Service Connect). Each task has its own least-privilege IAM task role and log group. Scaling: CPU/memory target tracking; analytics & recommendation also scale on SQS queue depth.', 470, 735, 740, 50, '#147EBA');

group('data', 'Private data subnets  10.20.20.0/24 · 10.20.21.0/24  (no route to the internet)', 450, 810, 780, 210, groups.dataSubnet);
icon('rds', 'Amazon RDS\nPostgreSQL 17, Multi-AZ optional\nencrypted, force SSL', 'rds', 'database', 520, 860);
note('dbs', 'database per service + least-privilege role:\nuser_db · activity_db · challenge_db · integration_db\nRow-Level Security per tenant', 640, 865, 300, 60, '#8E1E9C');
note('rdssg', 'rds-sg: 5432 only from app-sg', 640, 935, 220, 20, '#8E1E9C');
icon('vpce', 'Gateway endpoints\nS3 + DynamoDB', 'endpoints', 'network', 1050, 880, 48);

// regional managed services (two columns, short wrapped labels so nothing overlaps)
icon('eventbridge', 'Amazon EventBridge\nbus habitloop-events\nrules + archive', 'eventbridge', 'integration', 1330, 160);
icon('lambda', 'AWS Lambda\npartner-event-processor\nretries + DLQ', 'lambda', 'compute', 1530, 160);
icon('sqs', 'Amazon SQS\nqueue + DLQ per\nconsumer service', 'sqs', 'integration', 1330, 330);
icon('dynamodb', 'Amazon DynamoDB\nanalytics +\nrecommendations', 'dynamodb', 'database', 1530, 330);
icon('secrets', 'Secrets Manager\nJWT key, DB users,\ntokens', 'secrets_manager', 'security', 1330, 500);
icon('ecr', 'Amazon ECR\nprivate repos\nscan on push', 'ecr', 'compute', 1530, 500);
icon('iam', 'IAM roles\nleast privilege per\ntask and Lambda', 'identity_and_access_management', 'security', 1530, 670);
icon('cloudwatch', 'Amazon CloudWatch\nlogs, metrics,\nalarms, dashboard', 'cloudwatch_2', 'management', 1330, 860);
icon('sns', 'Amazon SNS\nalarm notifications', 'sns', 'integration', 1530, 860);

// ---- flows ---------------------------------------------------------------------------------------
edge('users', 'cloudfront', '(1)(2) HTTPS', { color: '#232F3E', width: 2 });
edge('partners', 'cloudfront', '(3) signed webhook', { color: '#E7157B', width: 2, exit: [1, 0.5], entry: [0, 0.75] });
edge('cloudfront', 's3', 'static assets (OAC)', { color: '#7AA116' });
edge('cloudfront', 'alb', 'pages, form actions, /api/*\n+ X-Origin-Verify', { color: '#8C4FFF', width: 2 });
edge('alb', 'ecs', 'HTTP to targets', { color: '#8C4FFF', width: 2, exit: [0.5, 1], entry: [0.08, 0] });
edge('ecs', 'rds', '(3)(5) TLS :5432', { color: '#C925D1', width: 2, exit: [0.08, 1], entry: [0.5, 0] });
// ECS cluster box: x 470..1210, y 430..730 - right-side ports are spread so edges use clear corridors
edge('ecs', 'eventbridge', '(3)(5)(6) PutEvents\n(transactional outbox)', { color: '#E7157B', exit: [0.95, 0], entry: [0, 0.5], waypoints: [[1173, 190]] });
edge('eventbridge', 'lambda', '(4) PartnerEventReceived', { color: '#E7157B' });
edge('lambda', 'eventbridge', '(4) PartnerEventNormalized', { color: '#E7157B', exit: [0.5, 0], entry: [0.5, 0], waypoints: [[1560, 130], [1360, 130]] });
edge('eventbridge', 'sqs', 'rules', { color: '#E7157B', exit: [0, 0.9], entry: [0, 0.15], waypoints: [[1305, 214], [1305, 339]] });
edge('sqs', 'ecs', '(5)(6)(7) poll', { color: '#E7157B', exit: [0, 0.5], entry: [1, 0.05], waypoints: [[1290, 360], [1290, 445]] });
edge('ecs', 'dynamodb', '(6)(7) via gateway endpoint', { color: '#C925D1', exit: [1, 0.17], entry: [0, 0.5], waypoints: [[1470, 481], [1470, 360]] });
edge('secrets', 'ecs', 'secrets', { color: '#DD344C', dashed: true, exit: [0, 0.5], entry: [1, 0.333] });
edge('ecr', 'ecs', 'image pull', { color: '#ED7100', dashed: true, exit: [0.5, 1], entry: [1, 0.7], waypoints: [[1560, 640], [1300, 640]] });
edge('ecs', 'cloudwatch', '(8) JSON logs + metrics', { color: '#E7157B', dashed: true, exit: [1, 0.97], entry: [0, 0.5], waypoints: [[1300, 721], [1300, 890]] });
edge('lambda', 'cloudwatch', '(8) logs', { color: '#E7157B', dashed: true, exit: [1, 0.5], entry: [0.5, 0], waypoints: [[1650, 190], [1650, 820], [1360, 820]] });
edge('cloudwatch', 'sns', 'alarms', { color: '#E7157B' });
edge('nat', 'igw', 'egress', { color: '#8C4FFF', dashed: true, exit: [0.5, 0], entry: [0, 0.5], waypoints: [[1070, 160], [1030, 160], [1030, 122]] });
edge('github', 's3', 'sync static assets', { color: '#6B7280', dashed: true, exit: [0.5, 0], entry: [0.5, 1], waypoints: [[100, 640], [270, 640]] });

const xml = `<mxfile host="app.diagrams.net" agent="habitloop-generator" version="24.7.17">
  <diagram id="habitloop-network" name="AWS network architecture">
    <mxGraphModel dx="1700" dy="1100" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1700" pageHeight="1100" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        ${cells.join('\n        ')}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;
const target = join(dirname(fileURLToPath(import.meta.url)), 'network-architecture.drawio');
writeFileSync(target, xml);
console.log(`wrote ${target} (${cells.length} cells)`);
