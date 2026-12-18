# Contact Research Chrome extension

This extension runs in Chrome’s side panel and uses a local mock search interface with synthetic records. It makes no requests to a live people-search site.

## Install

1. From this folder, run `npm ci` and `npm run build` (use `npm.cmd` in PowerShell if script execution is disabled).
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the `extension` folder.
3. Click **Contact Research** in Chrome’s Extensions menu to open its side panel.

## Run

1. Select `100_us_last_names.xlsx`, then click **Start**. The extension uses the first worksheet with `Last Name`, `City`, and `State` on the same header row. Empty input rows are ignored; partially filled rows are reported as missing input.
2. Click **Pause** to stop after the current action. If you close the panel or browser, reopen the panel and click **Resume** to continue from the saved checkpoint. The workbook and checkpoints stay in your Chrome profile.
3. Click **Export workbook** to download a separate `.xlsx` copy with `Research_Results`. You can also export partial results while paused. The original file is never overwritten, and the existing worksheets are preserved in the copy.

The mock includes results on multiple pages, ages at and outside the boundaries, duplicate and unauthorized records, and withheld or missing values. The supplied workbook also exercises a canceled request (Williams), a failed results page (Brown), and a search with no results (Jones). The progress panel counts eligible cards before deduplication and lists request errors, including recovered cancellations.
