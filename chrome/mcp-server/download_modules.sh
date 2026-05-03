#!/bin/bash

ARCHIVE_ROOT="/c/Users/isaac/Downloads/committedcoaches-archive"
YT_DLP="$ARCHIVE_ROOT/bin/yt-dlp.exe"
TAB_ID="451662828"

# Module definitions: slug|url
MODULES=(
  "five9-our-dialer|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/f9f48baf-7913-43d1-8d14-cb2c88a7b96d/posts/c0bb977b-8752-4be5-9359-a4804378f292"
  "how-to-access-weekly-sales-trainings|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/f9f48baf-7913-43d1-8d14-cb2c88a7b96d/posts/81b012a0-6286-40c1-b217-b2876a2831c3"
  "committed-coaches-standardized-pricing|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/1295d055-1693-4ae7-b2dc-fc0ebc821113/posts/383cbc92-2bf8-4f3b-904e-f0c2fc6fe629"
  "five9-dialer-checkout-training-1|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/1295d055-1693-4ae7-b2dc-fc0ebc821113/posts/016a37a1-6b92-4654-9f88-0fd89ee78805"
  "five9-dialer-checkout-training-2|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/1295d055-1693-4ae7-b2dc-fc0ebc821113/posts/6d4b26ae-0065-4e3b-b743-2391e96b0a49"
  "five9-dialer-checkout-training-3|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/1295d055-1693-4ae7-b2dc-fc0ebc821113/posts/7868e9e7-1168-4456-b5cb-25f122efd0af"
  "chq-overview|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/1295d055-1693-4ae7-b2dc-fc0ebc821113/posts/6a777c08-cef3-411f-9272-7dc812d0efce"
  "drc-close|https://members.committedcoaches.com/courses/products/00d3528b-88e2-4c69-9d7a-5bcac0ccc92a/categories/1295d055-1693-4ae7-b2dc-fc0ebc821113/posts/32609352-7558-4e0d-8f26-bd5ba6d0357e"
)

for MODULE_DEF in "${MODULES[@]}"; do
  SLUG="${MODULE_DEF%%|*}"
  URL="${MODULE_DEF#*|}"

  # Determine category from URL
  if [[ "$URL" == *"f9f48baf-7913-43d1-8d14-cb2c88a7b96d"* ]]; then
    CAT="step-1-account-setup"
  else
    CAT="step-2-enrolling-a-new-coaching-client"
  fi

  VIDEOS_DIR="$ARCHIVE_ROOT/ec-onboarding-start-here/$CAT/$SLUG/videos"

  # Check if videos already exist (>100KB)
  EXISTING=$(find "$VIDEOS_DIR" -type f \( -name "*.mp4" -o -name "*.webm" -o -name "*.mkv" \) -size +100k 2>/dev/null | wc -l)
  if [ "$EXISTING" -gt 0 ]; then
    echo "SKIP: $SLUG (has videos)"
    continue
  fi

  echo "PROCESS: $SLUG"
  mkdir -p "$VIDEOS_DIR"

  # Would navigate and extract m3u8 URLs here
  # This is a template - actual implementation needs Chrome tools
  echo "  Videos dir: $VIDEOS_DIR"
done
