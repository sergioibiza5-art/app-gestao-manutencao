# Efento local collection

The collector uses the same authenticated read endpoints as the installed gateway UI (10.3.0). It reads `/auth/` and `/sensors/` only. It never writes gateway settings, sensor names, measurement periods, calibration, network settings or server destinations.

## Runtime

- Windows task: `Oasipor - Recolha Efento`.
- Runs every minute and at login under the installing user's interactive Windows account, with limited privileges and hidden windows.
- The task starts `wscript.exe` with a local windowless launcher, which starts PowerShell hidden and waits for its exit code. This avoids Windows Terminal opening a console before PowerShell can apply `-WindowStyle Hidden`.
- Locking the screen is supported. Logging out, sleep, hibernation and shutdown stop collection. Power settings are not changed.
- Files are installed under `%LOCALAPPDATA%\Oasipor\Efento`; collection does not depend on Codex or the repository remaining open.
- Configuration and gateway session credentials are protected with Windows DPAPI for that account. The application stores only the ingestion key hash. Never commit or upload the protected configuration, session or outbox.
- The destination is restricted to the production app's HTTPS ingestion endpoint. The gateway remains on the existing local HTTP interface; no inbound ports or external access to the gateway are configured.

## Delivery And History

Each sample retains the gateway's Unix measurement timestamp, device serial, reported type, value and sign. Zero is a valid measurement. Missing/error values do not become zero. Readings are idempotent by timestamp, sensor serial and measurement type.

Snapshots are queued on disk before upload and removed only after a successful expected acknowledgement. Failed uploads remain queued. Local `status.json` reports collection time, queued snapshots and a sanitized error. The receiver maintains daily EFENTO imports separate from workbook imports. Existing workbooks and original readings are not overwritten.

This initial collector captures the latest sample at each poll. It does not retrieve the gateway's pre-installation archive or reconstruct readings missed while the collector computer was off or disconnected. Existing report imports remain available for historical data.

Temperature/humidity room names are associated only when they exactly match an existing room. Unmapped readings are retained but excluded from environmental aggregate reports until their association is confirmed. Pressure names and signs are never automatically inverted. Authorized users can associate sensors in the Environmental module; the association is audited and backfilled into that sensor's EFENTO history only.

The live panel distinguishes collector contact from measurement freshness. It refreshes once per minute while the page is visible. This integration is a reporting copy, not a replacement for the existing gateway or an independently certified alarm system.

## Operations

Pause or resume the local task without modifying the gateway:

```powershell
Disable-ScheduledTask -TaskName 'Oasipor - Recolha Efento'
Enable-ScheduledTask -TaskName 'Oasipor - Recolha Efento'
Start-ScheduledTask -TaskName 'Oasipor - Recolha Efento'
Get-ScheduledTaskInfo -TaskName 'Oasipor - Recolha Efento'
```

Initial setup uses `scripts/setup-efento-collector.ts` with `EFENTO_PASSWORD` in the local process environment. Subsequent runs reuse the protected configuration and update the installed collector/task. Missing local credentials with an existing gateway registration require deliberate administrator recovery; setup does not silently rotate a live key.

Run the unit, service/API and browser checks using `lib/efento.test.ts`, `scripts/verify-efento.ts` and `scripts/verify-efento-browser.ts`. HTTP/browser tests accept `EFENTO_TEST_URL`; browser tests accept `PLAYWRIGHT_PATH`. All test writes are limited to generated QA fixtures and cleaned up.
