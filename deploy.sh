#!/usr/bin/env bash
# Easier Translate - Cloud Run deploy with IAP
# Idempotent. Requires: gcloud auth, roles to deploy Cloud Run + manage IAP.
set -euo pipefail

PROJECT="${GOOGLE_CLOUD_PROJECT:-riojucu}"
REGION="${CLOUD_RUN_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-easier-translate}"
BUCKET="${GCS_BUCKET:-riojucu-easier-translate}"
RUNTIME_SA="easier-translate-runtime@${PROJECT}.iam.gserviceaccount.com"
IAP_USERS="${IAP_USERS:-andersonduboc@gmail.com,jaquelinemoribe@gmail.com,gabri.andrade@gmail.com}"

ENV_VARS="GOOGLE_CLOUD_PROJECT=${PROJECT}"
ENV_VARS="${ENV_VARS},GCS_BUCKET=${BUCKET}"
ENV_VARS="${ENV_VARS},FIRESTORE_DATABASE=(default)"
ENV_VARS="${ENV_VARS},MODEL_CAPTURE=gemini-3.8-flash"
ENV_VARS="${ENV_VARS},REGION_CAPTURE=global"
ENV_VARS="${ENV_VARS},MODEL_CAPTURE_FAST=gemini-3.5-flash-lite"
ENV_VARS="${ENV_VARS},REGION_CAPTURE_FAST=global"
ENV_VARS="${ENV_VARS},MODEL_TTS=gemini-3.8-flash-lite-tts"
ENV_VARS="${ENV_VARS},REGION_TTS=global"
ENV_VARS="${ENV_VARS},MODEL_LIVE=gemini-3.8-live"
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
  --concurrency 80 --session-affinity --timeout 3600 \
  --quiet

# IAP service agent must be able to invoke Cloud Run.
PROJECT_NUMBER=$(gcloud projects describe "${PROJECT}" --format='value(projectNumber)' --quiet)
gcloud run services add-iam-policy-binding "${SERVICE}" \
  --project "${PROJECT}" --region "${REGION}" \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
  --role="roles/run.invoker" --condition=None --quiet >/dev/null

# Grant allowed users access through IAP.
IFS=',' read -ra ALLOWED_USERS <<< "${IAP_USERS}"
for raw_user in "${ALLOWED_USERS[@]}"; do
  user="${raw_user// /}"
  [[ -z "${user}" ]] && continue
  gcloud iap web add-iam-policy-binding \
    --project "${PROJECT}" --region "${REGION}" \
    --resource-type=cloud-run --service="${SERVICE}" \
    --member="user:${user}" \
    --role="roles/iap.httpsResourceAccessor" --quiet
done

gcloud run services describe "${SERVICE}" --project "${PROJECT}" --region "${REGION}" \
  --format 'value(status.url)' --quiet
