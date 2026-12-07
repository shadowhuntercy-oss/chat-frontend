variable "aws_region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "ap-southeast-2"
}

variable "bucket_name" {
  description = "Globally unique frontend bucket name. Must end with the account ID to satisfy the org SCP."
  type        = string
  default     = "react-app-test-artifacts-496365232369"
}

variable "name_prefix" {
  description = "Prefix used for CloudFront/OAC names and tags."
  type        = string
  default     = "react-app"
}

variable "environment" {
  description = "Value for the Environment tag."
  type        = string
  default     = "test"
}

variable "price_class" {
  description = "CloudFront price class."
  type        = string
  default     = "PriceClass_100"

  validation {
    condition     = contains(["PriceClass_All", "PriceClass_200", "PriceClass_100"], var.price_class)
    error_message = "price_class must be PriceClass_All, PriceClass_200, or PriceClass_100."
  }
}

variable "api_base_url" {
  description = "Deployed serverless API base URL. Leave empty in local development to use the Vite proxy."
  type        = string
  default     = ""
}

variable "pusher_key" {
  description = "Public Pusher app key used by the browser. Never put the Pusher app secret here."
  type        = string
  default     = ""
  sensitive   = false
}

variable "pusher_cluster" {
  description = "Pusher cluster used by both the serverless publisher and the browser client."
  type        = string
  default     = "ap1"
}
