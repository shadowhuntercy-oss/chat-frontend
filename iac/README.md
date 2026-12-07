# Terraform — React on a dedicated S3 bucket + CloudFront

Frontend and backend are fully separated: this stack owns its **own S3 bucket** and does not touch `../serverless/iac/dev`'s artifacts bucket.

Managed resources:

- **S3 bucket** — private, dedicated to the React build
- **CloudFront OAC**
- **bucket policy** granting only that distribution read access
- **CloudFront distribution** — HTTPS via the free `*.cloudfront.net` domain

No Route 53, ACM certificate, public bucket policy, CORS config, or resource-group equivalent.

## Naming constraint

The org SCP denies `s3:CreateBucket` unless the name ends with the AWS account ID. Hence:

- bucket: `react-app-test-artifacts-496365232369`
- region: `ap-southeast-2`

Override `bucket_name` in `terraform.tfvars` if needed — keep the `-<account-id>` suffix.

## 1. Provision infrastructure

```bash
cd iac
cp terraform.tfvars.example terraform.tfvars   # optional override
terraform init
terraform apply
```

Outputs needed by GitHub Actions:

```bash
terraform -chdir=iac output -raw bucket_name
terraform -chdir=iac output -raw cloudfront_distribution_id
```

`terraform destroy` removes the bucket (with objects, because `force_destroy = true`), OAC, policy, and distribution.

### Generated Vite env file

`apply` also renders `../.env.dev` (gitignored) from `templates/env.tftpl` with the `VITE_`-prefixed values the dev server can read:

```bash
terraform -chdir=iac output -raw env_file_path   # ../.env.dev
```

`bun run dev` starts Vite with `--mode dev`, so the file is picked up. Only `VITE_*` variables are exposed to client code.

## 2. Configure GitHub Actions

Workflow: `.github/workflows/deploy.yml` (builds with Bun, syncs `dist/` to the bucket root, invalidates CloudFront on push to `main` or manual trigger).

Repository **Variables**:

| Variable | Value |
|---|---|
| `S3_BUCKET` | `react-app-test-artifacts-496365232369` (fallback for `VITE_S3_BUCKET`) |
| `CLOUDFRONT_DISTRIBUTION_ID` | Terraform output `cloudfront_distribution_id` (fallback for `VITE_CLOUDFRONT_DISTRIBUTION_ID`) |
| `AWS_REGION` | optional, defaults to `ap-southeast-2` (fallback for `VITE_AWS_REGION`) |

The build step also reads these `VITE_`-prefixed repository variables; Vite embeds only `VITE_*` names into the bundle. They can use the same values as `.env.dev`, so the deployed bundle matches local dev:

| Variable | Value |
|---|---|
| `VITE_ENVIRONMENT` | optional, defaults to `test` |
| `VITE_AWS_REGION` | optional, falls back to `AWS_REGION` |
| `VITE_S3_BUCKET` | optional, falls back to `S3_BUCKET` |
| `VITE_CLOUDFRONT_DISTRIBUTION_ID` | optional, falls back to `CLOUDFRONT_DISTRIBUTION_ID` |
| `VITE_SITE_URL` | Terraform output `website_url` |
| `VITE_API_BASE_URL` | deployed `../serverless` API URL; empty uses the local Vite proxy |
| `VITE_PUSHER_KEY` | public Pusher app key (same key as the serverless `PUSHER_KEY`) |
| `VITE_PUSHER_CLUSTER` | optional, defaults to `ap1` |

Set `api_base_url`, `pusher_key`, and `pusher_cluster` in `terraform.tfvars` to have
`terraform apply` write them into the generated `../.env.dev`. The Pusher **secret**
belongs only on the serverless side and must never be added to a `VITE_` variable.

Repository **Secrets**:

| Secret | Value |
|---|---|
| `AWS_ACCESS_KEY_ID` | from your IAM user |
| `AWS_SECRET_ACCESS_KEY` | from your IAM user |

IAM user needs: `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`, `cloudfront:CreateInvalidation`, `cloudfront:GetDistribution`.

## Notes

- **SPA routing**: 403/404 responses are rewritten to `/index.html`, so client-side routes work on refresh.
- **State is local** (`.terraform/`, `*.tfstate` are gitignored); keep `terraform apply` local for now.
- **OAC vs CORS**: OAC controls CloudFront → S3 access. CORS is unnecessary here because the browser only loads assets from the CloudFront origin.
- **SCP gotcha**: any future bucket must end in the account ID; that was the cause of the earlier `AccessDenied`.
