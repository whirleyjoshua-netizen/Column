#!/usr/bin/env bash
# The tests that run anywhere: no browser, no shared server, each on its own ports with stand-ins for outside
# services. GitHub runs them on every push and pull request (.github/workflows/tests.yml); locally:
#   bash tests/ci.sh [workdir]
# Browser tests (Chrome, the desktop app) and the ones that share a server still run with tests/run.sh on a Mac.
set -u
cd "$(dirname "$0")"
# Each local run gets its own folder: two sessions running this at once each clear their tests' data folders, and in
# one shared folder they cleared each other's mid-test (2026-11-29). GitHub's RUNNER_TEMP is already one per job.
WORK="${1:-${RUNNER_TEMP:+$RUNNER_TEMP/kloomie-ci}}"
[ -n "$WORK" ] || WORK="$(mktemp -d "${TMPDIR:-/tmp}/kloomie-ci.XXXXXX")"
mkdir -p "$WORK"
TESTS="admin agents alerts apiwide assets audit_access audit_agents audit_agents2 audit_agents3 audit_auth audit_batch10
  audit_batch7 audit_billing audit_billing2 audit_critical audit_dates audit_misc audit_money audit_oauth audit_quote
  audit_rules audit_safefetch audit_send audit_signin audit_signoff audit_storage audit_urls billing cards chatlinks chatpins chatsign chatask chatagent campaign_lock checklist job_lock job_tasks job_issues kind_steps playbooks contacts workload taskpresets finance_jobs finance_view price_list costing_truth finance_report receipts price_changed quiet_writes dom_null check_labels companycam ws_profile proof_links proof_attach teams whiteboard job_checklist audit_step1 role_access member_pause job_quote job_pipeline setup_trades invite_roles home_business timeclock job_trash pay_onsite quote_options quote_deposit quote_photos finance_tabs services job_services
  agent_perms agent_edit agent_build timeline_vis custmsg delteam flows_bus flows_steps flows_actions flows_vault flows_builder flows_agent jobcampaign jobsteps jobflows jobflows_defs jobflow_run jobs_list jobflow_stage jobflow_hidden jobflow_checks jobitems jobflow_money jobflow_auto customer_sends quote_look jobflow_links jobflow_gear member_prices jobs_tab jobs_map money_templates invoice_builder pdf_edit jobs_own jobs_move jobchat jobneeds jobboard forecast shifts hours analytics kpi_watch css_leaks joblinks history bookings inventory inventory_equipment inventory_links inventory_counts inventory_steps inventory_orders projects_archive cards_show inventory_labels inventory_requests member_access integrations docs_ask docs_blocks docs_pages docs_wiki dropbox dupnames engine templates contact_groups donepage step_resources step_autos task_autos task_drawer test_run sops workorders notion_import seo export gcontacts gmail hq hqeval hqlearn invoices leads leadsources website forms forms2 forms4 forms5 marketing news onboard phase_fields board_access flow_templates job_folders flow_builder2 flow_switch flow_auto
  quickbooks routes rules tech tech2 tech3 tech4 tech5 techai githubapp twilio twostep visibility zapier cal_layers board_kinds lead_speed omw_clock job_time checklists step_tools step_tools_keep trade_services"
failed=()
for t in $TESTS; do
  start=$(date +%s)
  out=$(node "$t.mjs" "$WORK" 2>&1)
  rc=$?
  echo "$t: $(echo "$out" | tail -1) ($(( $(date +%s) - start ))s)"
  if [ $rc -ne 0 ]; then
    failed+=("$t")
    echo "$out" | grep -E "^FAIL|Error" | head -10 | sed 's/^/    /'
  fi
done
if [ ${#failed[@]} -gt 0 ]; then
  echo "Failed: ${failed[*]}"
  exit 1
fi
echo "All passed."
