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

## 2. Configure GitHub Actions

Workflow: `.github/workflows/deploy.yml` (builds with Bun, syncs `dist/` to the bucket root, invalidates CloudFront on push to `main` or manual trigger).

Repository **Variables**:

| Variable | Value |
|---|---|
| `S3_BUCKET` | `react-app-test-artifacts-496365232369` |
| `CLOUDFRONT_DISTRIBUTION_ID` | Terraform output `cloudfront_distribution_id` |
| `AWS_REGION` | optional, defaults to `ap-southeast-2` |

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
