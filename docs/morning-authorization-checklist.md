# Owner connection checklist

Start at [Studio](https://studio.webxni.com/). Use the email allowed by the organization's Access policy. Confirm the correct website and **production** label before saving a credential. Open a separate private application and OAuth client for preview. Do not send passwords, API keys, private keys, JSON files or one-time codes in a chat or a ticket.

## 1. Access and scope

- Confirm the account in the sidebar. Open a website, check the Administrator or Owner badge, then open Settings → Team & activity. A Cloudflare login alone does not confer a Studio membership.
- Add only approved team members. Reviewers can read and decide on content without access to leads, publishing or credentials. Editors can draft and work on leads for their assigned site. Owners control the business. Keep owner sign-in in place when testing a restricted identity.
- If a test service is needed, approve its exact environment, application, role, website and expiry in advance. Test allowed and denied operations and remove the temporary identity, policy and client afterward.

## 2. Google Search Console and Analytics

1. Open [Google setup in Studio](https://studio.webxni.com/?setup=google&site=daniels-main). In the intended [Google Cloud project](https://console.cloud.google.com/apis/library), enable **Google Search Console API**, **Google Analytics Admin API** and **Google Analytics Data API**.
2. Configure the consent screen. Grant only `https://www.googleapis.com/auth/webmasters.readonly` and `https://www.googleapis.com/auth/analytics.readonly`. When using a test audience, add the intended account. Testing grants can expire. For durable production use, complete Google's audience and verification requirements for the project.
3. Create a [Web application OAuth client](https://console.cloud.google.com/auth/clients). Register exactly `https://studio.webxni.com/api/integrations/google/callback`. A separate preview client uses `https://webxni-studio-preview.emarketwizdigit.workers.dev/api/integrations/google/callback`.
4. In Studio choose the downloaded web client JSON and **Check and save client**, or enter the ID and secret directly. Choose **Continue with Google**, select the account with read access to both services and approve the two requested scopes. Studio uses a one-time state and PKCE. A browser session at Google alone cannot refresh metrics in the Worker.
5. Open [Connections by website](https://studio.webxni.com/?tab=coverage) and match properties. Check each property and HTTPS stream, especially a shared domain or multiple GA4 properties. Select the right matches and explicitly choose whether to sync daily. A selection expires after 20 minutes. A refresh revalidates access. Unmatched entries remain pending.
6. Open Website → SEO & insights, sync both services, compare one date range with Google's own reports and check the last sync time. Use **Keyword targets** to check a phrase on a single page. Only the selected period is queried. Search Console average position combines search observations across devices and locations. The target market label is a planning aid.

## 3. GitHub and releases

In [GitHub setup](https://studio.webxni.com/?setup=github&site=daniels-main) choose **Register with GitHub**. An authorized GitHub account owner creates the private App. Install it using **Only select repositories**, starting with `marvinesu/daniellock-key`. The manifest requests contents and pull requests write, metadata, Actions, checks and statuses read. It requests no webhooks or organization access. The UI also accepts a dedicated existing App with those exact permissions.

Open Website → Releases and check the live target. A marked-up source, reviewed document, passing repository workflow and preserved build marker must agree. Select an accepted revision only when the files are authorized for the selected repository. A public branch exposes the content and assets immediately. Build review, exact authorization, publication and post-deployment verification are separate steps. The previous pilot approval applies solely to the [recorded release](daniels-pilot-verification.md).

## 4. Hostinger, WordPress and live controls

- In [Hostinger setup](https://studio.webxni.com/?setup=hostinger) connect a dedicated token from [hPanel](https://hpanel.hostinger.com/profile/api). Include registrar dates or Agency plans only if authorized. The administrator checks matches, aliases and unregistered sites. New entries go through onboarding. A hosting inventory match alone gives no WordPress editing credentials.
- In [WordPress setup](https://studio.webxni.com/?setup=wordpress) select the right site, then its exact root hostname. Use a dedicated least-privileged editor and a revocable WordPress **application password** created under its profile. Studio verifies HTTPS, REST API, host, installation and capabilities before showing supported actions. Verify posts, pages, revisions, media rights and the native preview. A WordPress media upload can make an original publicly accessible. Get explicit authorization first.
- In Settings → Site & renewal, enter a manual annual date or align it with the confirmed domain expiration. Choose automatic Studio pause only if appropriate. The date does not bill the customer or renew a domain. Restore from Trash returns to paused state. Review grants, notifications, schedules and keys before resuming.
- For live availability or tracking, use Settings → Live site. Install only a reviewed connector through the site's existing deployment or WordPress administrator. Check the downloadable SHA-256, pair the exact host and inspect its policy. Review the proposed differences, consent behavior and recovery path before confirming a change. Hostinger maintenance is a separate option for a uniquely verified WordPress installation. Confirm the expected live state afterward.

## 5. Clarity, assistant and leads

- In [Microsoft Clarity](https://clarity.microsoft.com/projects), select the exact matching project. Use Settings → Data Export to generate its token. Enter the project ID and token in [Clarity setup](https://studio.webxni.com/?setup=clarity). Verify the observed URL and device data. A project email, similar name or script identifier alone cannot prove a mapping. This data connection does not add scripts to a site.
- Choose [OpenAI](https://studio.webxni.com/?setup=openai) or [Anthropic](https://studio.webxni.com/?setup=anthropic). Supply a dedicated API key, model ID and daily run cap. Confirm provider billing and applicable data handling before use. In Website → Assistant select the provider, approved facts, voice, restrictions and allowed tools. Begin with one manual audit. Inspect its evidence, request a draft and confirm the diff. Enable only the chosen schedules. External service clients use the [agent guide](../public/agent-guide.md).
- In Settings → Forms & alerts, connect the relevant signed server source. Use a fictional event in preview. Real call tracking requires a call provider. Choose a team recipient and authorize email separately after verifying the sender domain. Inspect provider delivery before retrying. Review any existing mixed-source queue from Leads. Imported events never trigger alerts.
- If a site does not need an integration, leave it disconnected. Revoke any unused grant in both Studio and its provider. Confirm that the related scheduled runs have stopped.
