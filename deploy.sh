#!/usr/bin/env bash
# Easier Translate — Cloud Run deploy with IAP (single-user access)
# Idempotent. Requires: gcloud auth, roles to deploy Cloud Run + manage IAP.
set -euo pipefail

PROJECT="${GOOGLE_CLOUD_PROJECT:-riojucu}"
REGION="${CLOUD_RUN_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-easier-translate}"
BUCKET="${GCS_BUCKET:-riojucu-easier-translate}"
RUNTIME_SA="easier-translate-runtime@${PROJECT}.iam.gserviceaccount.com"
IAP_USER="${IAP_USER:-andersonduboc@gmail.com}"

ENV_VARS="GOOGLE_CLOUD_PROJECT=${PROJECT}"
ENV_VARS="${ENV_VARS},GCS_BUCKET=${BUCKET}"
ENV_VARS="${ENV_VARS},FIRESTORE_DATABASE=(default)"
ENV_VARS="${ENV_VARS},MODEL_CAPTURE=gemini-3.1-flash-lite"
ENV_VARS="${ENV_VARS},REGION_CAPTURE=global"
ENV_VARS="${ENV_VARS},MODEL_LIVE=gemini-3.1-flash-live-preview-04-2026"
ENV_VARS="${ENV_VARS},REGION_LIVE=us-central1"

echo ">>> Deploying ${SERVICE} to ${PROJECT}/${REGION}..."
gcloud run deploy "${SERVICE}" \
  --source . \
  --project "${PROJECT}" \
  --region "${REGION}" \
  --no-allow-unauthenticated \
  --iap \
  --service-account "${RUNTIME_SA}" \
  --set-env-vars "${ENV_VARS}" \
  --memory 1Gi --cpu 1 \
  --min-instances 0 --max-instances 3 \
  --concurrency 80 --session-affinity --timeout 3600

# IAP service agent must be able to invoke Cloud Run.
PROJECT_NUMBER=$(gcloud projects describe "${PROJECT}" --format='value(projectNumber)')
gcloud run services add-iam-policy-binding "${SERVICE}" \
  --project "${PROJECT}" --region "${REGION}" \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
  --role="roles/run.invoker" --condition=None --quiet >/dev/null

# Grant the single user access through IAP.
gcloud iap web add-iam-policy-binding \
  --project "${PROJECT}" --region "${REGION}" \
  --resource-type=cloud-run --service="${SERVICE}" \
  --member="user:${IAP_USER}" \
  --role="roles/iap.httpsResourceAccessor" --quiet

gcloud run services describe "${SERVICE}" --project "${PROJECT}" --region "${REGION}" \
  --format 'value(status.url)'
