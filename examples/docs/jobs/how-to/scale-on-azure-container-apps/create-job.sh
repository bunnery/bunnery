# An event job: ACA asks the scaler API every 30 seconds and
# starts a replica per 500 jobs waiting, up to five at once.
az containerapp job create \
  --name emails-worker \
  --resource-group my-app \
  --environment my-app-env \
  --trigger-type Event \
  --replica-timeout 3600 \
  --replica-retry-limit 1 \
  --image registry.example.com/my-app/worker:1.0.0 \
  --cpu 0.5 --memory 1Gi \
  --min-executions 0 --max-executions 5 \
  --polling-interval 30 \
  --scale-rule-name demand \
  --scale-rule-type metrics-api \
  --scale-rule-metadata \
    "url=https://api.example.com/scaler/queues/emails/demand" \
    "valueLocation=demand" "targetValue=500" "authMode=bearer" \
  --scale-rule-auth "token=scaler-token" \
  --secrets "scaler-token=replace-me-with-32-random-characters"
