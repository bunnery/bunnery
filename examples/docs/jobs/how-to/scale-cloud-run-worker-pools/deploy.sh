# The scaler API: a service that keeps one instance up,
# since something must answer while no worker runs.
gcloud run deploy jobs-scaler-api \
  --image us-central1-docker.pkg.dev/my-project/my-app/scaler-api:1.0.0 \
  --region us-central1 \
  --min-instances 1 \
  --no-allow-unauthenticated \
  --set-secrets "SCALER_TOKEN=scaler-token:latest,JOBS_URL=jobs-url:latest"

# The workers: a pool that starts with none. CREMA sets
# its instance count from then on.
gcloud run worker-pools deploy emails-worker \
  --image us-central1-docker.pkg.dev/my-project/my-app/worker:1.0.0 \
  --region us-central1 \
  --instances 0 \
  --set-secrets "JOBS_URL=jobs-url:latest"
