# Foodish privacy policy

Status: draft, 1 December 2026. Not yet in force.
Applies to: the Foodish browser extension for Chrome and Firefox, and the Foodish servers it talks to (`data.foodish.fyi` and `api.foodish.fyi`).

Foodish reads the Coles and Woolworths product pages you open and describes the products on your device. This policy explains exactly what leaves your device, why, and what happens to it.

## In short

- Foodish never sends your cart, your browsing history, your watch-lists, your settings or your install ID.
- If product contribution is on (it is on by default, and the welcome screen lets you turn it off), Foodish sends **product facts** from pages you open: ingredients, allergens, nutrition and similar. It sends them only when the product is new to Foodish or differs from Foodish's copy. Each contribution carries a token that changes every day.
- With your consent, Foodish sends **counts of fields it failed to read**, such as "ingredients could not be read on 3 Woolworths product pages". These counts contain no product, page or user details. On Firefox you choose this when you install; on Chrome it is on by default, shown on the welcome screen, and can be turned off.
- Once a day the extension **downloads** the product dataset. Like any download, this reveals your IP address to the server.
- Foodish does not store IP addresses. With each contribution and confirmation, the server keeps a **network value**: a number from 0 to 65,535 derived from part of the IP address and a salt that changes daily. It is used only to stop one network posing as many contributors, and it cannot be linked back to a network once that day's salt is deleted (see [Network values](#network-values)).
- Foodish has no accounts, no ads, no analytics or tracking scripts, and does not sell or share data.

## What is sent, and when

### 1. Product contributions (when contribution is on)

When you open a product page, the extension compares the product with its local copy of the dataset. It sends a contribution only when the product is not in the dataset, or when the page shows different ingredients, allergens, nutrition or pack size. If nothing has changed, nothing is sent. The same product version is sent at most once a day, and only from a page the extension read completely: if the ingredients or nutrition could not be read, nothing is sent.

Contributions go to `https://api.foodish.fyi/v1/contribute`. The request carries no cookies and no page address (referrer).

A contribution contains exactly these fields, and no others (the server rejects anything extra):

| Field | What it is |
| --- | --- |
| `contractVersion` | The version of the data format |
| `token` | The daily contributor token (see below) |
| `product.retailer` | `coles` or `woolworths` |
| `product.retailerSku` | The retailer's product number |
| `product.gtin` | The barcode number, if the page shows it |
| `product.name`, `product.brand` | Product name and brand |
| `product.packSize`, `product.servingSize` | For example 500 g, or 30 g per serve |
| `product.ingredientsRaw` | The ingredient list as shown on the page |
| `product.ingredientsIsImage` | Whether the retailer shows ingredients only as an image |
| `product.allergens` | "Contains" and "may contain" lists |
| `product.nutrition` | The nutrition panel per 100 g or 100 mL, and per serve |
| `product.hsr` | The Health Star Rating, if shown |
| `product.categoryPath` | The retailer's category, for example "Pantry > Breakfast" |
| `product.extractedAt` | The time the extension read the page |
| `contentHash` | A fingerprint of the ingredients, allergens, nutrition and pack size, used to match versions |
| `extVersion`, `rulesVersion` | The extension version and the version of its page-reading rules |

The price, the page address, product images, reviews and marketing text are not sent.

### 2. Confirmations (when contribution is on)

When a product version in the dataset is waiting for confirmation and you open that product's page, the extension sends a confirmation: whether the page **matches** the pending version or **differs** from it. Changes are published only after independent contributors agree.

A confirmation contains exactly: `contractVersion`, `token`, `versionId` (which pending version it refers to), `contentHash` and `verdict` (`match` or `differ`).

Confirmations go to `https://api.foodish.fyi/v1/confirm`, also without cookies or a page address.

For each confirmation, the server stores a record: which version it refers to, the verdict, the day, a SHA-256 hash of the token, and a network value. A contribution is recorded the same way, as a confirmation of the version it contains. The extension does not send the network value; the server derives it from the connection. See [Network values](#network-values).

### 3. Extraction-failure counts (with your consent)

Retailers change their websites without notice. To find out when Foodish can no longer read a page, the extension counts the fields it failed to read and sends the totals at most once an hour.

Each report contains exactly: `contractVersion`, `retailer` (`coles` or `woolworths`), `pageType` (`product`, `list` or `cart`), `field` (one of a fixed list, such as `ingredients` or `nutrition`), `rulesVersion`, `extVersion` and `count`.

A report carries no token, no product, no page address and no time. Counts from many pages are added together before they are sent. If a send fails, the counts are discarded, not stored for later.

Failure counts are optional, and Foodish works the same without them. They are counted and sent only while you consent:

- **Firefox:** they are "technical and interaction data". Firefox's install prompt shows this as a choice you can switch off, and you can change it later in the Add-ons Manager (`about:addons`, Foodish, the "Permissions and data" section).
- **Chrome:** the **Send anonymous error counts** setting. It is on by default, the welcome screen tells you about it, and you can turn it off in the extension's settings.

If you withdraw consent, counts not yet sent are discarded, not sent.

### 4. Daily dataset download (always)

Once a day the extension downloads a small manifest file from `data.foodish.fyi` and, if needed, the latest product dataset and page-reading rules. These downloads send no data about you or your browsing. As with any download, the server sees your IP address and the request.

## What is never sent

- Your cart, or which products you add to it
- Your browsing history, the pages you visit, or how long you stay
- Your watch-lists and settings
- Your install ID
- Prices, or anything you type on the retailer's site
- Your name, email address, retailer account or any login details
- Anything about websites other than coles.com.au and woolworths.com.au. The extension does not run on other sites.

Scoring, the cart summary and watch-list alerts all run on your device.

## The contributor token and the install ID

When you install Foodish, the extension creates an **install ID**: 32 random bytes stored in the browser's extension storage. It is not derived from anything about you or your device. **The install ID never leaves your device.**

Each contribution and confirmation carries a **contributor token** instead. The token is computed on your device as HMAC-SHA-256 of the install ID, keyed with a random value (the "daily salt") that Foodish publishes in the daily manifest and changes every day.

- On any one day, your contributions share a token. This lets Foodish count how many *different* contributors agree on a product version, so that one install counts only once.
- Tokens from different days cannot be linked to each other, or to you, without the install ID, which Foodish never receives.
- Each daily salt belongs to one calendar day in Australian Eastern Standard Time (AEST, UTC+10 all year). The extension uses a salt only on its own day: after midnight AEST it sends nothing until it has synced the new day's manifest (published from 03:00 AEST). Contributions are skipped in that gap, not saved for later. So each token is used on one day only.

You can make a new install ID at any time with **Reset contributor ID** in the extension's settings. Tokens after a reset cannot be linked to tokens before it.

## IP addresses and Cloudflare

Foodish's servers run on Cloudflare (Workers, R2 storage, D1 database, Queues and Workers Analytics Engine). Cloudflare acts as Foodish's service provider (processor) and handles every request to `data.foodish.fyi` and `api.foodish.fyi`.

Your browser's connection to those servers necessarily reveals your IP address and browser details, such as the user agent, to Cloudflare. Foodish:

- does not store or log IP addresses or user agents. Request logging (Workers Logs) is turned off;
- uses the IP address in transit to limit how many requests one address can make, and to derive the network value described below. The IP address itself is then discarded;
- does not use IP addresses to locate you, or to link contributions or confirmations across days.

### Network values

A change is published only when independent contributors agree. Contributor tokens are made on the device, so one person could make many. To stop one network from posing as many contributors, the server keeps a network value with each confirmation record (contributions included):

1. It takes the network part of the IP address: the first three numbers of an IPv4 address (the /24 prefix, for example `203.0.113`) or the first 48 bits of an IPv6 address (the /48 prefix). The rest of the address is not used.
2. It computes SHA-256 of a random value (a salt) joined to that prefix. The server creates a new salt for each day (Australian Eastern Standard Time). The salt is never published or sent to the extension.
3. It keeps only the first 16 bits of the result: a number from 0 to 65,535. Many different networks share each number.

Confirmation records with the same network value on the same day count as one contributor, and the number of records one network value can add per day is limited. The value is not used for anything else.

While a day's salt exists, someone with access to it could check whether a particular network prefix gives a particular value. The salt is deleted after its day ends. From then on, that day's values cannot be linked back to a network, or to values from other days. Raw IP addresses and prefixes are never stored. Network values are deleted with their confirmation records, after 30 days.

Cloudflare processes request data under its own privacy policy (<https://www.cloudflare.com/privacypolicy/>) and may handle it outside Australia.

## How long data is kept

| Data | Kept |
| --- | --- |
| Product facts (contributions) | As long as Foodish runs. They become part of the public product dataset and change history. They contain nothing about the contributor. |
| Confirmation records (a hash of the contributor token, the network value, the day and the verdict) | Deleted after 30 days |
| The server's daily salt for network values | Deleted after its day ends (AEST) |
| Extraction-failure counts | Stored as aggregate counts in Cloudflare Workers Analytics Engine, which deletes them after three months |
| IP addresses | Not stored by Foodish (only the network value above) |

## What is stored on your device

| Where | What |
| --- | --- |
| IndexedDB (`foodish` database) | The product dataset, the page-reading rules, the time of the last sync, the current daily salt and sync retry counts |
| Extension storage (local) | The install ID, your settings (including whether to send error counts, on Chrome), your watch-lists, and which product versions were contributed today (retailer product number and content fingerprint, cleared daily) so they aren't sent twice |
| Extension storage (session) | Failure counts waiting to be sent. Cleared when the browser closes. |

This storage belongs to the extension. Websites, including Coles and Woolworths, cannot read it.

### Deleting your data

- **Uninstalling** Foodish deletes everything above from your browser.
- **Reset contributor ID** replaces the install ID, so your future tokens cannot be linked to your past ones.
- Turning **contribution** off stops contributions and confirmations immediately.
- Declining or withdrawing consent for **error counts** stops them and discards any not yet sent.

Foodish cannot find or delete your past contributions on request, because nothing links them to you. Confirmation records, with their token hashes and network values, are deleted after 30 days in any case.

## Personal information and the Privacy Act

Foodish is designed not to collect personal information as defined in the *Privacy Act 1988* (Cth): information or an opinion about an identified individual, or an individual who is reasonably identifiable.

- What Foodish stores is about products, not people.
- It has no accounts and receives no names, email addresses, contact details or retailer logins.
- The install ID stays on your device. The token Foodish receives changes daily and cannot be linked across days, or to a person, without that ID.
- Failure counts are aggregated and carry no identifier at all.
- IP addresses pass through Cloudflare in transit but are not stored or logged by Foodish. The network value kept with each confirmation record is shared by many networks, and once that day's salt is deleted it cannot be linked back to any network.

Foodish follows the Australian Privacy Principles in spirit: it collects only what the extension needs (APP 3), tells you what it collects here and in the extension (APP 5), does not use or disclose data for any other purpose (APP 6), does not use it for direct marketing (APP 7), discloses that Cloudflare may process data overseas (APP 8), lets you take part without identifying yourself (APP 2), and keeps data secure and deletes what it no longer needs (APP 11).

## Sharing and selling

Foodish does not sell, rent or trade data, and does not use it for advertising, profiling or credit decisions. Only Cloudflare, as described above, processes it on Foodish's behalf.

Published outputs contain product facts only: the product dataset the extension downloads, aggregate statistics, and the history of confirmed changes at <https://foodish.fyi/changes>.

## Children

Foodish is a general-audience tool for grocery shoppers and is not directed at children. It does not knowingly collect personal information from anyone, including children under 13.

## Changes to this policy

If Foodish changes what it sends, this policy will be updated before the change ships, with a new date at the top. A change that sends a new kind of data will be shown in the extension and need your consent before it applies. Past versions are kept in the public source repository: <https://github.com/andrewbrereton/foodish-extension/commits/main/docs/privacy.md>.

## Source code

The extension is open source (GPL-3.0), so you can check these claims: <https://github.com/andrewbrereton/foodish-extension>. The data formats are in `src/contract/`, the failure counts and their consent check in `src/telemetry/`, and the contributor token in `src/contribute/token.ts`.

## Contact

Questions or concerns about privacy: `privacy@foodish.fyi` <!-- TODO(Andrew): confirm or create this address before publishing. -->

If you are not satisfied with the response, you can contact the Office of the Australian Information Commissioner: <https://www.oaic.gov.au>.
