output "bucket_name" {
  description = "Dedicated frontend S3 bucket."
  value       = aws_s3_bucket.site.id
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution ID, used for cache invalidations."
  value       = aws_cloudfront_distribution.site.id
}

output "website_url" {
  description = "HTTPS URL of the deployed site."
  value       = "https://${aws_cloudfront_distribution.site.domain_name}"
}
