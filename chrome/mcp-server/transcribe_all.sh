#!/bin/bash
python_path="/c/Python310/python.exe"
whisper_script="C:/Users/isaac/.claude/whisper_openai.py"

declare -i total=0 written=0 skipped=0 errors=0 fallback_api=0 fallback_local=0 fallback_cli=0
start_time=$(date +%s)

videos=(
"C:\Users\isaac\Downloads\committedcoaches-archive\chq-overview\videos\video-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\chq-overview\chq-overview\videos\chq-overview.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\chq-overview\drc-script-close\videos\drc-script-close.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\financing-overview\financing-overview\videos\financing-overview.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\how-to-make-your-first-150k-cash-collected\role-play\videos\role-play.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\how-to-make-your-first-150k-cash-collected\top-closers-skills-using-the-quiz-submissions-to-build-the-b\videos\top-closers-skills-using-the-quiz-submissions-to-build-the-b.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-0.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-2.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-3.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-4.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-5.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-6.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-7.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-8.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\fear-trust-objection\videos\video-9.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\financial-objection-is-there-an-additional-cost-so-how-much\videos\video-0.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\financial-objection-is-there-an-additional-cost-so-how-much\videos\video-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\live-call-example-guarantee\videos\live-call-example-guarantee.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\most-common-objections\videos\most-common-objections.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\objection-can-i-cancel\videos\objection-can-i-cancel.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\objection-handling-can-i-cancel-script\videos\objection-handling-can-i-cancel-script.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\supp-bundle\videos\video-0.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\supp-bundle\videos\video-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\supp-bundle\videos\video-2.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\supp-bundle\videos\video-3.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\objections\supp-bundle\videos\video-4.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-1-fast-script-drc-2-0\videos\script-1-fast-script-drc-2-0.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-0.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-2.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-3.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-4.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-5.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-6.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-7.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-8.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\scripts\script-2-drc-script-with-responses\videos\video-9.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\welcome-start-here-how-to-hit-your-first-50000\enrollment-coach-complance-info-sheet\videos\enrollment-coach-complance-info-sheet.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\welcome-start-here-how-to-hit-your-first-50000\our-product-the-client-experience\videos\our-product-the-client-experience.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\welcome-start-here-how-to-hit-your-first-50000\script-1-fast-script-drc-2-0\videos\script-1-fast-script-drc-2-0.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\welcome-start-here-how-to-hit-your-first-50000\script-2-drc-script-with-responses\videos\script-2-drc-script-with-responses.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\welcome-start-here-how-to-hit-your-first-50000\script-overview\videos\script-overview.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\drc-2-0-sales-training\welcome-start-here-how-to-hit-your-first-50000\welcome\videos\welcome_1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\client-journey\videos\client-journey.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\deliverables\videos\deliverables.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\our-amazing-5-star-reviews\videos\our-amazing-5-star-reviews.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\our-client-s-success-starts-with-you\videos\video-01.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\our-client-s-success-starts-with-you\videos\video-02.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\personal-coaching-vs-committed-care\videos\personal-coaching-vs-committed-care.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\pricing-guide\videos\pricing-guide.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\coaching-program-overview\quiz\videos\quiz.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-1-account-setup\five9-our-dialer\videos\five9-our-dialer.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-1-account-setup\go-high-level-social-fitness-network-setup\videos\go-high-level-social-fitness-network-setup.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-1-account-setup\how-to-access-weekly-sales-trainings\videos\how-to-access-weekly-sales-trainings.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-1-account-setup\setup-chronos\videos\setup-chronos.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-1-account-setup\start-here\videos\start-here-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-1-account-setup\start-here\videos\start-here.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-2-enrolling-a-new-coaching-client\chq-overview\videos\chq-overview.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-2-enrolling-a-new-coaching-client\committed-coaches-standardized-pricing\videos\committed-coaches-standardized-pricing.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-2-enrolling-a-new-coaching-client\drc-close\videos\drc-close.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-2-enrolling-a-new-coaching-client\five9-dialer-checkout-training-1\videos\five9-dialer-checkout-training-1.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-2-enrolling-a-new-coaching-client\five9-dialer-checkout-training-2\videos\five9-dialer-checkout-training-2.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-2-enrolling-a-new-coaching-client\five9-dialer-checkout-training-3\videos\five9-dialer-checkout-training-3.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-3-compliance\compliance-form-signed-when-onboarding\videos\compliance-form-signed-when-onboarding.mp4"
"C:\Users\isaac\Downloads\committedcoaches-archive\ec-onboarding-start-here\step-3-compliance\compliance-how-we-grade-calls\videos\video-0.mp4"
)

for video_path in "${videos[@]}"; do
  total=$((total+1))
  txt_path="${video_path}.txt"

  # Skip if transcript exists and is >100 bytes
  if [[ -f "$txt_path" ]] && [[ $(stat -c%s "$txt_path" 2>/dev/null || stat -f%z "$txt_path" 2>/dev/null) -gt 100 ]]; then
    echo "$(basename "$video_path"): skip"
    skipped=$((skipped+1))
    continue
  fi

  echo "$(basename "$video_path"): transcribing..."

  # Run whisper and capture output
  transcript=$("$python_path" "$whisper_script" "$video_path" 2>&1)
  exit_code=$?

  if [[ $exit_code -eq 0 ]]; then
    echo "$transcript" > "$txt_path"
    bytes=$(stat -c%s "$txt_path" 2>/dev/null || stat -f%z "$txt_path" 2>/dev/null)
    echo "$(basename "$video_path"): $bytes bytes"
    written=$((written+1))

    # Track fallback path used (simple heuristic)
    if echo "$transcript" | grep -q "OpenAI"; then
      fallback_api=$((fallback_api+1))
    elif echo "$transcript" | grep -q "local"; then
      fallback_local=$((fallback_local+1))
    else
      fallback_cli=$((fallback_cli+1))
    fi
  else
    echo "$(basename "$video_path"): ERROR - $transcript"
    errors=$((errors+1))
  fi
done

end_time=$(date +%s)
elapsed=$((end_time - start_time))

echo ""
echo "=== SUMMARY ==="
echo "Total: $total videos"
echo "Written: $written transcripts"
echo "Skipped: $skipped (already had .txt)"
echo "Errors: $errors"
echo "Fallback path: API=$fallback_api, local=$fallback_local, CLI=$fallback_cli"
echo "Time: ${elapsed}s"
