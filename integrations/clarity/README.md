# WebXNI Studio and Microsoft Clarity MCP

This optional local helper reads a list of Clarity projects and selected project totals. It runs Microsoft’s official MCP server as a child process, uses its browser sign-in and opens no public port. You choose the projects each time. It never runs a background export. A Studio administrator reviews the results before importing a snapshot. Direct Clarity Data Export connections in Studio remain separate.

## Run on the computer with your browser

1. Install [Node.js 24 LTS](https://nodejs.org/) with npm. Extract the whole folder. Do not run inside a ZIP file.
2. Optional for an agency with multiple clients. Download `studio-websites.json` in Studio and put it beside this file to restrict the selection to approved hosts. Check that file before use.
3. On Windows, open `Start-Windows.cmd`. On macOS or Linux open a terminal in this folder and run `sh start.sh`. These launchers run `npm ci --ignore-scripts --no-fund --no-audit` followed by `node review.mjs`. They use the lockfile in this folder. No administrator rights are needed.
4. Complete the Clarity sign-in in your browser. Use the Microsoft account chosen for Clarity. The browser returns to a temporary 127.0.0.1 address. Do not copy this link or any credentials into a message. If you have an existing MCP sign-in, make sure it is the intended account. Sign out via Microsoft's MCP logout in your client before switching accounts.
5. Review the displayed projects. Enter the numbers for the websites you manage, separated by commas. You may type `ALL` for all displayed projects if each domain appears only once. The optional AI citation overview requires verified AI Visibility domains. The launcher requests one analytics aggregate per selection and an optional citation overview. Microsoft service limits apply.
6. Inspect the resulting `clarity-*.json` file. In Studio open **Connections by website → Clarity MCP**. Choose the file, check each matched hostname and project ID, and confirm only the matches you trust. Keep the file private and delete it when it is no longer needed.

## What stays local

Microsoft MCP uses the operating system credential store if available. The helper never reads the underlying token, changes a default project or transmits a file to Studio. Selected project IDs, canonical hosts and recognized numeric summaries appear in the JSON. No project names, query strings, full URLs, visitor records, recordings, raw service responses, keys or tracking code are included. Avoid using a shared computer.

The report requests the previous seven complete UTC calendar days. The dashboard uses a natural-language query, so confirm the dates and figures in Clarity before using the data for decisions. Unknown, ambiguous or unavailable values are omitted. Missing figures do not imply zero. The file is owner-supplied evidence, not a signed assertion from Microsoft. A project may contain data from more than one site. Only import single-site projects.

The helper pins server 3.0.0 and overrides its older Zod dependency to 4.6.7 for GHSA-mrhx-c7xc-m3w5. Run `npm test` and `node review.mjs --check` after installing dependencies to check the local filter and server handshake. The [Microsoft guide](https://learn.microsoft.com/en-us/clarity/third-party-integrations/clarity-mcp-server) covers interactive clients, OAuth, project roles and other features. For direct MCP use in an editor, configure the official server there. Studio does not request recordings or permissions to generate or delete topic reports.
