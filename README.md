# QuoteGenerator

Create email-ready quotes from a project-hosted Excel price list. Search
products, adjust quantities and discounts, and copy a formatted quote into
your email.

**Live app:** [https://vivekgondil.github.io/QuoteGenerator/](https://vivekgondil.github.io/QuoteGenerator/)

## Quick start

1. Open the live app and wait for the price list and No-Rebate rules to load
   automatically.
2. Choose an **Active Catalog** and search for a product.
3. Enter a **Qty** beside a search result, then click **Add** or the result row
   to add that amount to the quote.
4. Enter a **Quote Name**, adjust quantities and discounts, and review **Settings**.
5. Click **Export to Excel** to download a price-list-formatted workbook
   containing the quote items, or click **Generate Quote** and then **Copy to
   Clipboard**.
6. Paste the copied quote into an Outlook or Gmail message using normal paste
   to retain the table formatting.

## Project structure

The app remains a no-build static site. JavaScript is organized by feature in
`scripts\` (shared helpers, state, catalog, search, quote, saved quotes, and the
bootstrap entry point), and the stylesheet is split into cascade-ordered
sections in `styles\`. `index.html` loads these files in dependency order.

Search results and cart product details show the product title followed by
available `ProductId`, `SkuId`, `Segment`, `Tags`, `TermDuration`, and
`BillingPlan` values without field labels, separated by `|`. Unit Sell Price
appears without a heading: right-aligned in search results and after the
product details in the cart. Base Cost is retained as an additional unlabeled
cart detail, not as a separate pricing column.

The generated quote omits differentiator details and shows the `Product ID`
column before Description, along with the final unit selling price. It does not
include a separate SKU ID column.

**Export to Excel** downloads a workbook named after the current quote (for
example, `Quote 1.xlsx`). It uses the project price list as a template, keeps
its catalog sheets, columns, and formatting, and includes only the quoted
products on their matching sheets. Quantity, effective discount, extra
discount, discounted price, and line total are included; the discounted-price
and total cells remain formulas. The **Extra Discount %** column preserves the
discount entered in the cart, while **Effective Discount %** shows the overall
discount against the original unit sell price; these can differ when the price
list already has a baseline discount. Multi-year split items are exported as
one row per year with that year's extra discount and the year shown in the
product title.

## 1. Automatic price list loading

The app loads `Pricelist\CHANNEL_PRICELIST_DEC_26.xlsx` automatically when
the page opens. A browser page cannot read a local disk path directly, so the
app requests this relative project file over HTTP. The static host must publish
the workbook at that project path; for local testing, serve the project over
HTTP rather than opening `index.html` as a `file://` URL. The backslash path
above is the source of truth in the app; it is converted to forward slashes only
when constructing the web request.

The browser stores the parsed catalog and its source filename together in
`localStorage`:

- If the stored filename is `CHANNEL_PRICELIST_DEC_26.xlsx`, the app uses the
  stored catalog without downloading or parsing the workbook again.
- If no catalog is stored, or the stored filename differs, the app fetches and
  parses the configured workbook. Once parsing succeeds, it replaces the full
  stored catalog (not just a matching row) with the new catalog and filename.
- If fetching, parsing, or storage fails, the app reports the error and keeps
  the previously stored catalog rather than leaving storage partially cleared.

To update the price list while keeping its current filename, replace the
workbook at the path above, delete the `pricingDB` entry from this site's
browser local storage, and reload the page. A same-name file is otherwise
treated as already loaded and will not be re-downloaded. To rename the
workbook, update `PRICE_LIST_SOURCE_PATH` in `scripts\app-state.js` to its new relative path
and publish both the code and workbook; the filename difference causes a full
catalog reload.

After the price list is available, the app also fetches
`Pricelist\NON REBATED SKU 1CT OCT 2026.xlsx` and applies its first worksheet's
identifier rows as No-Rebate rules. This file is fetched on every page open, so
replacing its contents at the same path takes effect on the next reload. If it
is renamed, update `NO_REBATE_SOURCE_PATH` in `scripts\app-state.js` and publish the code and
workbook together. The status below **Memory Loaded** reports the result.

### File format

The workbook must contain at least one valid product row. Use the first row
as column headers. Each product row needs a recognized name column and a price
column. Common supported headers include:

| Data | Supported headers |
| --- | --- |
| Product name | `SkuTitle`, `ProductTitle`, `ProductName`, `Description` |
| List price | `ERP`, `ERPPrice`, `ListPrice` |
| Selling price | `UnitSellPrice`, `UnitSell`, `Price` |
| Discounted price / cost | `DiscountedPrice`, `DiscountPrice`, `Cost` |
| Optional identifiers | `SkuId`, `SKU`, `ProductId`, `ItemNumber`, `PartNumber`, `PartNo`, `MPN` |

Header matching ignores case, spaces, and punctuation. For example, `Part No`
and `PartNo` are both recognized.

Example CSV:

```csv
SkuTitle,PartNumber,ERP,DiscountedPrice
Example Product A,PART-001,1000,900
Example Product B,PART-002,2000,1800
```

When a discounted price/cost column is populated, it becomes the quote's base
cost. Otherwise, the importer falls back to a recognized list or selling price.
Unit Sell Price is included as an unlabeled value in product details. Quote
calculations continue to use `Discounted Price` as the base cost when it is
present. Prices are displayed in Indian rupees (INR).

### Workbook sheets

- Every worksheet in an Excel workbook is processed separately.
- Sheets with recognized product and price rows appear in **Active Catalog**
  using only their sheet names.
- Empty sheets and sheets without recognized product/price columns do not
  create catalog entries.
- Duplicate display names are skipped within each sheet, not across sheets.
- **Data Preview** displays the first 100 catalog rows overall.

## 2. Find products and build a quote

1. Choose a sheet or file in **Active Catalog** to browse up to 50 products
   without typing, or select **Search All Catalogs** and enter a search term.
2. Search by product description, SKU, part number, or other imported details.
3. Set the **Qty** beside a result and click **Add**. Clicking elsewhere on the
   result row also adds the displayed quantity.
   Products already in the quote stay visible with an **IN CART** label and
   disabled controls; removing one from the quote makes it selectable again.
4. Change **Qty** and **Extra Disc** for each line as needed. Discounts range
   from 0% to 100%; the increase/decrease controls move in 0.25 percentage-point
   steps, including the default and per-year discounts. **Final Sell** and
   **Ext Total** update automatically.
5. Use a line's remove button to delete it, or **Clear Quote** to empty the
   current quote.

Use **New Quote** to start a separate quote with a new name and identity.
This clears the current quote's items. Automatic names use the highest saved
`Quote N` number plus one: a saved `Quote 2` makes the next draft `Quote 3`.
If there are no saved numbered quotes, the draft is named `Quote 1`.
Starting unsaved drafts does not advance the number; custom names and names
such as `Quote 2 (Copy)` do not count toward numbering.
Click **Save Quote** or **Generate Quote** first if you want the current quote
retained in **Saved Quotes**.

## 3. Configure pricing and quote details

Select the gear icon in the header to open **Settings** in a popup. Click
outside the popup or use its close button to dismiss it.

| Setting | How to use it |
| --- | --- |
| Default Margin Discount (%) | Sets the starting extra discount for newly added products; existing lines are unchanged. |
| Tax Rate (%) | Sets the tax percentage; the initial default is 18%. |
| Include Tax in Final Quote | Controls whether tax is included in the generated totals. When unchecked, the quote's terms state "Taxes extra." |
| Enable "Split into 3 years" discount feature | Shows the three-year discount option on eligible quote lines. |
| Price Validity | Sets the validity date shown in the quote; initially defaults to the current month's last day. |
| Commercial Disclaimer / Additional Conditions | Starts with the default commercial disclaimer below. Edits are saved as you type and restored on reload. |

> **Commercial Disclaimer:** For any Annual / Monthly, Triennial / Annual orders, Microsoft DTP will remain fixed as applicable for the subscription term. Any additional Savex/distributor discount over DTP is linked to the prevailing Microsoft incentive structure and eligibility and may change during subsequent billing periods. If the applicable incentive is reduced, withdrawn, or the SKU becomes non-incentivized, the corresponding distributor discount may be reduced or become NIL.

The saved text is included in every generated quote. You can customize it or
clear it; the latest value is kept in this browser's local storage.

For eligible products, click **Split into 3 years** on the quote line to enter
separate discounts for Years 1, 2, and 3. The base cost is divided across the
three years before each year's discount is applied; it is not charged in full
three times. Click **Use single discount** to return to a single discount.

## 4. Automatic No-Rebate rules

The app loads `Pricelist\NON REBATED SKU 1CT OCT 2026.xlsx` after the master
price list. It scans the first worksheet for identifiers such as `SkuId`,
`ProductId`, or `PartNumber` and marks matching products **NO REBATE**.
Newly added quote lines for those products cannot receive extra discounts.
Check the status below **Memory Loaded** for the load result.

When both Product ID and SKU ID exist, they are matched together to avoid
confusing products that reuse the same SKU ID. Part numbers can also match.
Only the first worksheet is scanned. Existing No-Rebate flags are refreshed
from this file each time the app opens.

Rules are applied automatically during startup. They do not retroactively
change lines already in the current quote or saved quotes.

## 5. Generate and share a quote

1. Give the quote a meaningful **Quote Name**.
2. Review quantities, discounts, tax, validity, and conditions.
3. Click **Generate Quote** to save the quote and open the **Email-Ready Quote**
   preview.
4. Click **Copy to Clipboard** and paste into your email editor.

The output includes product descriptions, unit prices, quantities, line totals,
and applicable discounts, tax, validity, and the saved commercial disclaimer
or additional conditions.
To save without opening the email preview, click **Save Quote** below the cart.
The quote stays in the editor and appears in **Saved Quotes**, with a save
confirmation. Saving or generating an already saved quote updates that entry
rather than creating a duplicate. Empty quotes cannot be saved.

## 6. Manage and back up saved quotes

In the **Saved Quotes** sidebar tab:

- Search for a saved quote and click it to load it into the editor.
- Duplicate a quote to create a separate copy.
- Delete individual quotes, or select checkboxes and use **Delete Selected**.
- Click **Export** to download saved quotes as JSON. If any quotes are
  selected, only those are exported; otherwise, all saved quotes are exported.
  A single quote uses its sanitized quote name as the filename; multiple quotes
  use a count and timestamp.
- Click **Import** and choose a previously exported JSON file to add its
  quotes to the current saved list. The file is validated before saving, and
  imports create new entries rather than replacing existing ones.

Saved quote exports do not back up the price catalog, No-Rebate workbook, or
global settings. Keep both project workbooks and their configured paths in sync.

## Browser storage and troubleshooting

### Using a phone

The search box and filter icon stay pinned below the header while scrolling.
The Active Catalog selector appears above search at the top of the page and
hides after scrolling to keep the search row compact. The quote name and **New
Quote** button share one row. The quote cart uses labeled product cards on small
screens, with larger inputs and touch buttons. Scroll down below the cart
actions for **Saved Quotes**; open Settings from the gear icon in the header.
Price-list previews and generated email tables scroll horizontally inside
their panels; the copied email keeps its table layout.

- The catalog (including its source filename), current quote, saved quotes, and
  most quote settings are stored in your browser's local storage. They do not
  automatically sync to another browser, device, or site address.
- Clearing site data or ending a private-browsing session can remove stored
  work. Export important saved quotes regularly.
- Price-list parsing runs in the browser. Internet access is needed to load
  the hosted app, the workbook over HTTP, and its external parsing libraries.
- **Price list failed to load:** verify the workbook exists at
  `Pricelist\CHANNEL_PRICELIST_DEC_26.xlsx` in the published project, and check
  its sheet headers and supported product/price columns. The app preserves any
  previously stored catalog when loading fails.
- **No-Rebate rules failed to load:** verify
  `Pricelist\NON REBATED SKU 1CT OCT 2026.xlsx` is published and that its first
  worksheet contains identifiers matching the price list.
- **No search results:** check the selected catalog or switch to
  **Search All Catalogs**. Global search requires a search term.
- **Missing parser error:** check your internet connection and reload the app.
- **Email formatting is lost:** use normal paste rather than paste-as-plain-text
  in an email editor that supports HTML. 