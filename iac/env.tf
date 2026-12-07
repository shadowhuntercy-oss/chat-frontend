# ---------------------------------------------------------------------------
# Vite dev env file. Vite only exposes VITE_-prefixed variables to the client.
# Regenerate with `terraform -chdir=iac apply` after infrastructure changes.
# ---------------------------------------------------------------------------
resource "local_file" "dev_env" {
  filename = "${path.module}/../.env.dev"
  content = templatefile("${path.module}/templates/env.tftpl", {
    environment     = var.environment
    aws_region      = var.aws_region
    bucket_name     = aws_s3_bucket.site.id
    distribution_id = aws_cloudfront_distribution.site.id
    site_url        = "https://${aws_cloudfront_distribution.site.domain_name}"
    api_base_url    = var.api_base_url
    pusher_key      = var.pusher_key
    pusher_cluster  = var.pusher_cluster
  })
  file_permission = "0600"
}
