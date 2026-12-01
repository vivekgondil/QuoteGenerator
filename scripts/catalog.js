'use strict';

function persistPricingDatabase(fileName = storedPriceListFileName) {
    localStorage.setItem('pricingDB', JSON.stringify({ fileName, items: pricingDatabase }));
}

function updatePriceListStatus(message, isError = false) {
    const status = document.getElementById('priceListStatus');
    if (status) {
        status.textContent = message;
        status.style.color = isError ? 'var(--danger)' : '';
    }
}

async function loadBundledPriceList() {
    const fileName = PRICE_LIST_SOURCE_PATH.split(/[\\/]/).pop();
    const hasStoredRecord = localStorage.getItem('pricingDB') !== null;
    if (hasStoredRecord && storedPriceListFileName === fileName) {
        updatePriceListStatus(`Loaded ${fileName} from browser storage; loading No-Rebate rules...`);
    } else {
        updatePriceListStatus(`Loading ${fileName}...`);
        let parsedItems;
        try {
            parsedItems = parsePriceListWorkbook(await fetchProjectWorkbook(PRICE_LIST_SOURCE_PATH), fileName);
            // One localStorage value keeps the complete catalog and its filename together.
            // Replacing it in a single write avoids leaving a partially-cleared catalog if
            // fetching, parsing, or storage fails.
            localStorage.setItem('pricingDB', JSON.stringify({ fileName, items: parsedItems }));
        } catch (error) {
            console.error('Failed to load the bundled price list.', error);
            const message = `Unable to load ${fileName}: ${error.message || 'the file could not be read or parsed'}`;
            updatePriceListStatus(message, true);
            showToast(message, 'error', 8000);
            return;
        }

        pricingDatabase = parsedItems;
        storedPriceListFileName = fileName;
        updateMemoryDisplay();
        updateCatalogFilterButtons();
        renderDbPreview();
        executeSearch();
        updatePriceListStatus(`Loaded ${fileName} (${pricingDatabase.length} products); loading No-Rebate rules...`);
    }

    await loadBundledNoRebateList();
}

async function fetchProjectWorkbook(sourcePath) {
    // Static pages cannot read a project path from disk. Fetch it over HTTP instead;
    // convert the Windows-style source path only at the web-request boundary.
    const requestPath = sourcePath.replace(/\\/g, '/');
    const response = await fetch(requestPath);
    if (!response.ok) throw new Error(`The workbook request failed (HTTP ${response.status}).`);
    return response.arrayBuffer();
}

async function loadBundledNoRebateList() {
    const fileName = NO_REBATE_SOURCE_PATH.split(/[\\/]/).pop();
    try {
        const workbook = XLSX.read(await fetchProjectWorkbook(NO_REBATE_SOURCE_PATH), { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) throw new Error('The workbook contains no worksheets.');
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
            defval: '', raw: false, blankrows: false
        });
        if (rows.length === 0) throw new Error('The first worksheet contains no rows.');

        applyNoRebateRows(rows, true);
        updatePriceListStatus('');
    } catch (error) {
        console.error('Failed to load the bundled No-Rebate file.', error);
        const message = `Unable to load ${fileName}: ${error.message || 'the file could not be read or parsed'}`;
        updatePriceListStatus(`Price list loaded, but ${message}`, true);
        showToast(message, 'error', 8000);
    }
}

// --- Price List Loading ---
function parsePriceListWorkbook(arrayBuffer, fileName) {
    if (typeof XLSX === 'undefined') throw new Error('The Excel parser is unavailable.');

    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    const parsedItems = [];

    workbook.SheetNames.forEach(sourceSheet => {
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sourceSheet], {
            defval: '', raw: false, blankrows: false
        });
        const seenInThisSheet = new Set();

        rows.forEach((row, rowIndex) => {
            const keyMap = {};
            const searchBlobArray = [];
            const differentiatorArray = [];
            const differentiatorFields = [];

            Object.keys(row).forEach(rawKey => {
                const val = row[rawKey] ? row[rawKey].toString().trim() : '';
                const cleanKey = rawKey.toLowerCase().replace(/[^a-z0-9]/g, '');
                keyMap[cleanKey] = rawKey;
                if (!val) return;

                const isPriceColumn = cleanKey.match(/erp|listprice|unitsell|price|discountedprice|cost/);
                const isCoreColumn = cleanKey.match(/skutitle|producttitle|productname|description|skuid|productid|partnumber|publisher|changeindicator|itemnumber|sku/);
                if (!isPriceColumn && isCoreColumn) searchBlobArray.push(val.toLowerCase());
                if (!isCoreColumn && !isPriceColumn && val.toLowerCase() !== 'null' && val.toLowerCase() !== 'na') {
                    differentiatorArray.push(val);
                    differentiatorFields.push({ label: rawKey.trim(), value: val });
                }
            });

            const nameKey = keyMap.skutitle || keyMap.producttitle || keyMap.productname || keyMap.description;
            const erpKey = keyMap.erp || keyMap.erpprice || keyMap.listprice;
            const unitSellKey = keyMap.unitsellprice || keyMap.unitsell || keyMap.price;
            const discPriceKey = keyMap.discountedprice || keyMap.discountprice || keyMap.cost;
            const skuIdKey = findIdColumnKey(keyMap, SKU_ID_ALIASES);
            const productIdKey = findIdColumnKey(keyMap, PRODUCT_ID_ALIASES);
            const partNumberKey = findIdColumnKey(keyMap, PART_NUMBER_ALIASES);
            const segmentKey = keyMap.segment;
            const tagsKey = keyMap.tags;
            const termDurationKey = keyMap.termduration;
            const billingPlanKey = keyMap.billingplan;
            const readValue = key => key && row[key] != null ? row[key].toString().trim() : '';

            let validPriceKey = null;
            if (erpKey && row[erpKey] && parseMoneyString(row[erpKey]) > 0) validPriceKey = erpKey;
            else if (unitSellKey && row[unitSellKey] && parseMoneyString(row[unitSellKey]) > 0) validPriceKey = unitSellKey;
            else if (discPriceKey && row[discPriceKey] && parseMoneyString(row[discPriceKey]) > 0) validPriceKey = discPriceKey;
            else if (erpKey && row[erpKey] && row[erpKey].toString().trim() !== '') validPriceKey = erpKey;
            else if (unitSellKey && row[unitSellKey] && row[unitSellKey].toString().trim() !== '') validPriceKey = unitSellKey;
            else if (discPriceKey && row[discPriceKey] && row[discPriceKey].toString().trim() !== '') validPriceKey = discPriceKey;

            if (!nameKey || !validPriceKey) return;

            const parsedBase = parseMoneyString(row[validPriceKey]);
            const parsedErp = (erpKey && row[erpKey]) ? parseMoneyString(row[erpKey]) : parsedBase;
            const parsedUnitSell = (unitSellKey && row[unitSellKey]) ? parseMoneyString(row[unitSellKey]) : parsedBase;
            const parsedDiscPrice = (discPriceKey && row[discPriceKey]) ? parseMoneyString(row[discPriceKey]) : parsedBase;
            let visualDisplayName = row[nameKey].trim();
            const displayIdKey = skuIdKey || productIdKey || partNumberKey;
            if (displayIdKey && row[displayIdKey]) visualDisplayName += ` [${row[displayIdKey].trim()}]`;
            if (differentiatorArray.length > 0) visualDisplayName += ` [${differentiatorArray.join(' | ')}]`;
            if (seenInThisSheet.has(visualDisplayName)) return;
            seenInThisSheet.add(visualDisplayName);

            parsedItems.push({
                id: Date.now() + Math.random(), sourceFile: fileName, sourceSheet, name: visualDisplayName,
                // Used as a validated fast path when matching quote items to workbook rows for export.
                sourceRow: rowIndex + 2,
                title: row[nameKey].trim(), searchBlob: searchBlobArray.join(' '),
                rawSkuMatches: buildSkuMatchKeys(row, skuIdKey, productIdKey, partNumberKey),
                productId: readValue(productIdKey), skuId: readValue(skuIdKey),
                segment: readValue(segmentKey), tags: readValue(tagsKey),
                termDuration: readValue(termDurationKey), billingPlan: readValue(billingPlanKey),
                erp: parsedErp, unitSell: parsedUnitSell, csvDiscPrice: parsedDiscPrice,
                isNoRebate: false, differentiators: differentiatorFields
            });
        });
    });

    if (parsedItems.length === 0) {
        throw new Error('No valid product rows were found. Check the workbook sheets, product-name headers, and price columns.');
    }
    return parsedItems;
}

function updateMemoryDisplay() {
    const memoryStatus = document.getElementById('memoryStatus');
    const memoryFileNames = document.getElementById('memoryFileNames');
    const lockedCount = pricingDatabase.filter(item => item.isNoRebate).length;
    if (memoryStatus) {
        memoryStatus.textContent = `Loaded SKUs: ${pricingDatabase.length.toLocaleString('en-IN')} | Locked SKUs: ${lockedCount.toLocaleString('en-IN')}`;
    }
    if (memoryFileNames) {
        const priceListFileName = PRICE_LIST_SOURCE_PATH.split(/[\\/]/).pop();
        const noRebateFileName = NO_REBATE_SOURCE_PATH.split(/[\\/]/).pop();
        memoryFileNames.textContent = `Price list: ${priceListFileName}\nNon-rebated: ${noRebateFileName}`;
    }
}

function getCatalogId(item) {
    return item.sourceSheet == null ? item.sourceFile : JSON.stringify([item.sourceFile, item.sourceSheet]);
}

function getCatalogLabel(item) {
    return item.sourceSheet == null ? item.sourceFile : `${item.sourceFile} - ${item.sourceSheet}`;
}

function getCatalogButtonLabel(item) {
    return item.sourceSheet || item.sourceFile;
}

function updateCatalogFilterButtons() {
    const filterValue = document.getElementById('fileFilter');
    const currentSelection = filterValue.value;
    const catalogs = new Map(pricingDatabase.map(item => [getCatalogId(item), getCatalogButtonLabel(item)]));
    const selectedCatalog = pendingFilterRestore && catalogs.has(pendingFilterRestore.activeCatalog)
        ? pendingFilterRestore.activeCatalog
        : catalogs.has(currentSelection) ? currentSelection : 'all';
    filterValue.value = selectedCatalog;

    const buttonGroup = document.getElementById('catalogFilterButtons');
    buttonGroup.innerHTML = '';
    const options = [['all', '-- Search All Catalogs --'], ...[...catalogs].sort((a, b) => a[1].localeCompare(b[1]))];
    options.forEach(([catalogId, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'filter-chip catalog-filter-chip' + (catalogId === selectedCatalog ? ' active' : '');
        button.dataset.catalogId = catalogId;
        button.textContent = label;
        button.setAttribute('aria-pressed', String(catalogId === selectedCatalog));
        button.onclick = () => handleCatalogSelection(catalogId);
        buttonGroup.appendChild(button);
    });
    populateDifferentiatorKeyOptions();
}

// Items in the selected catalog (or the whole
// database when "All Catalogs" is active). Shared by the search and the "More Options" filters.
function getCatalogScopedDB() {
    const activeCatalog = document.getElementById('fileFilter').value;
    return activeCatalog !== 'all' ? pricingDatabase.filter(i => getCatalogId(i) === activeCatalog) : pricingDatabase;
}

// Concepts we'd rather default the 3 filter facets to when the loaded price list has them,
// since they're the fields reps filter by most often. Each inner list is a set of aliases for
// the same concept, checked in priority order; falls back to the first 3 labels otherwise.

// Picks up to 3 default facet keys: the preferred concepts above (Billing Plan, Term Duration,
// Segment) if present in this catalog's differentiator columns, then fills any remaining slots
// with the next labels alphabetically.
function getDefaultFacetKeys(sortedLabels) {
    const cleanToLabel = new Map(sortedLabels.map(label => [label.toLowerCase().replace(/[^a-z0-9]/g, ''), label]));
    const cleanKeys = [...cleanToLabel.keys()];

    const preferred = [];
    PREFERRED_FACET_ALIASES.forEach(aliases => {
        let match = aliases.map(alias => cleanToLabel.get(alias)).find(Boolean);
        if (!match) {
            const hit = aliases.map(alias => cleanKeys.find(k => k.includes(alias))).find(Boolean);
            match = hit ? cleanToLabel.get(hit) : null;
        }
        if (match && !preferred.includes(match)) preferred.push(match);
    });

    const remaining = sortedLabels.filter(label => !preferred.includes(label));
    return [...preferred, ...remaining].slice(0, 3);
}

// Populates every "Advanced Filters" facet with the distinct differentiator columns (e.g.
// Billing Term, Segment) found in the current catalog scope, letting the user narrow results
// to exact column/value combinations instead of relying on free-text matching alone.
function populateDifferentiatorKeyOptions() {
    const labels = new Set();
    getCatalogScopedDB().forEach(item => (item.differentiators || []).forEach(d => labels.add(d.label)));
    const sortedLabels = [...labels].sort((a, b) => a.localeCompare(b));
    const defaultKeys = getDefaultFacetKeys(sortedLabels);
    const restoreFacets = pendingFilterRestore ? pendingFilterRestore.facets || [] : null;

    [...document.querySelectorAll('.filter-facet')].forEach((facet, index) => {
        const keySelect = facet.querySelector('.filter-key-select');
        const currentSelection = keySelect.value;

        keySelect.innerHTML = '<option value="">Choose a field…</option>';
        sortedLabels.forEach(label => {
            const opt = document.createElement('option');
            opt.value = label;
            opt.text = label;
            keySelect.appendChild(opt);
        });
        // Priority: a restored session beats everything (even an empty/cleared choice), then
        // the facet's own live selection, then Billing Plan/Term Duration/Segment if present,
        // then the "first 3 keys" default for brand-new panels.
        if (restoreFacets) keySelect.value = labels.has((restoreFacets[index] || {}).key) ? restoreFacets[index].key : '';
        else if (labels.has(currentSelection)) keySelect.value = currentSelection;
        else keySelect.value = defaultKeys[index] || '';
        populateDifferentiatorValueOptions(facet);
    });
    pendingFilterRestore = null; // consumed once; later catalog/DB changes rely on live DOM state
    updateFilterCountBadge();
}

// Renders the available values for a facet as toggle chips instead of a native multi-select,
// which is easier to scan and doesn't require ctrl/cmd-click to select more than one value.
function populateDifferentiatorValueOptions(facet) {
    const keySelect = facet.querySelector('.filter-key-select');
    const chipList = facet.querySelector('.filter-chip-list');
    const selectedKey = keySelect.value;
    const index = Number(facet.dataset.filterIndex);
    const domSelected = new Set([...chipList.querySelectorAll('.filter-chip.active')].map(c => c.dataset.value));
    const restoreFacet = pendingFilterRestore ? (pendingFilterRestore.facets || [])[index] : null;
    const wantedSelected = domSelected.size > 0 || !restoreFacet || restoreFacet.key !== selectedKey
        ? domSelected
        : new Set(restoreFacet.values || []);

    chipList.innerHTML = '';
    chipList.classList.remove('is-empty');
    if (!selectedKey) return;

    const values = new Set();
    getCatalogScopedDB().forEach(item => (item.differentiators || []).forEach(d => {
        if (d.label === selectedKey) values.add(d.value);
    }));

    if (values.size === 0) {
        chipList.classList.add('is-empty');
        return;
    }

    [...values].sort((a, b) => a.localeCompare(b)).forEach(value => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'filter-chip' + (wantedSelected.has(value) ? ' active' : '');
        chip.dataset.value = value;
        chip.textContent = value;
        chip.onclick = () => {
            chip.classList.toggle('active');
            updateFilterCountBadge();
            saveFilterState();
            executeSearch();
        };
        chipList.appendChild(chip);
    });
}

// Reads the current key + selected chip values out of each facet's DOM state (no separate
// JS state to keep in sync). Facets without a key or without any selected value are ignored.
function getActiveDifferentiatorFilters() {
    return [...document.querySelectorAll('.filter-facet')].map(facet => {
        const key = facet.querySelector('.filter-key-select').value;
        const values = [...facet.querySelectorAll('.filter-chip.active')].map(c => c.dataset.value);
        return { key, values };
    }).filter(f => f.key && f.values.length > 0);
}

// Persists only the catalog + "More Options" filter selections (not the free-text search box)
// so they're restored on the next page load.
function saveFilterState() {
    const activeCatalog = document.getElementById('fileFilter').value;
    const facets = [...document.querySelectorAll('.filter-facet')].map(facet => ({
        key: facet.querySelector('.filter-key-select').value,
        values: [...facet.querySelectorAll('.filter-chip.active')].map(c => c.dataset.value)
    }));
    localStorage.setItem('searchFilterState', JSON.stringify({ activeCatalog, facets }));
}

function updateFilterCountBadge() {
    const badge = document.getElementById('filterCountBadge');
    const toggleBtn = document.getElementById('filterToggleBtn');
    if (!badge || !toggleBtn) return;
    const count = getActiveDifferentiatorFilters().length;
    badge.textContent = count;
    badge.style.display = count > 0 ? 'inline-block' : 'none';
    toggleBtn.classList.toggle('has-active-filters', count > 0);
}

function toggleFilterPanel() {
    document.getElementById('filterPanel').classList.toggle('active');
}

function clearAllDifferentiatorFilters() {
    // Only deselect the chosen values; leave each facet's chosen field (key) alone.
    document.querySelectorAll('.filter-facet .filter-chip.active').forEach(chip => chip.classList.remove('active'));
    updateFilterCountBadge();
    saveFilterState();
    executeSearch();
}

function handleDifferentiatorKeyChange(rowIndex) {
    const facet = document.querySelector(`.filter-facet[data-filter-index="${rowIndex}"]`);
    populateDifferentiatorValueOptions(facet);
    updateFilterCountBadge();
    saveFilterState();
    executeSearch();
}

function handleCatalogFilterChange() {
    populateDifferentiatorKeyOptions();
    saveFilterState();
    executeSearch();
}

function handleCatalogSelection(catalogId) {
    const filterValue = document.getElementById('fileFilter');
    if (filterValue.value === catalogId) return;
    filterValue.value = catalogId;
    document.querySelectorAll('#catalogFilterButtons .catalog-filter-chip').forEach(button => {
        const selected = button.dataset.catalogId === catalogId;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
    });
    handleCatalogFilterChange();
}

function renderDbPreview() {
    const tbody = document.getElementById('dbPreviewBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (pricingDatabase.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: #999; padding: 20px;">The price list is loading or unavailable.</td></tr>';
        return;
    }
    const previewSet = pricingDatabase.slice(0, 100);
    previewSet.forEach(item => {
        const badge = item.isNoRebate ? '<span class="tag-nr">NO REBATE</span>' : '<span style="color:#666; font-size:10px;">Standard</span>';
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="font-size: 11px; color: #666;">${escapeHtml(getCatalogLabel(item))}</td>
            <td style="font-size: 12px; font-weight: bold;">${item.name}</td>
            <td>${formatINR(item.erp)}</td>
            <td>${formatINR(item.csvDiscPrice)}</td>
            <td>${badge}</td>
        `;
        tbody.appendChild(tr);
    });
}

function applyNoRebateRows(rows, replaceExistingRules = false) {
    let flaggedCount = 0, failedMatchCount = 0, noIdColumnCount = 0;
    let loggedColumnsOnce = false;
    const getRowMatchKeys = row => {
        const keyMap = {};
        Object.keys(row).forEach(key => { keyMap[key.toLowerCase().replace(/[^a-z0-9]/g, '')] = key; });
        return buildSkuMatchKeys(
            row,
            findIdColumnKey(keyMap, SKU_ID_ALIASES),
            findIdColumnKey(keyMap, PRODUCT_ID_ALIASES),
            findIdColumnKey(keyMap, PART_NUMBER_ALIASES)
        );
    };

    if (replaceExistingRules && !rows.some(row => getRowMatchKeys(row).length > 0)) {
        throw new Error('No usable SKU, product, or part-number identifiers were found.');
    }
    if (replaceExistingRules) pricingDatabase.forEach(item => { item.isNoRebate = false; });

    rows.forEach(row => {
        if (!loggedColumnsOnce) {
            loggedColumnsOnce = true;
            console.log("No-Rebate file columns:", Object.keys(row));
        }

        const nrMatches = getRowMatchKeys(row);
        if (nrMatches.length === 0) {
            noIdColumnCount++;
            failedMatchCount++;
            return;
        }

        let matchFound = false;
        pricingDatabase.forEach(item => {
            if (nrMatches.some(nrId => item.rawSkuMatches && item.rawSkuMatches.includes(nrId) && nrId !== "")) {
                matchFound = true;
                if (!item.isNoRebate) { item.isNoRebate = true; flaggedCount++; }
            }
        });
        if (!matchFound) failedMatchCount++;
    });

    if (rows.length > 0 && noIdColumnCount === rows.length) {
        console.warn("No-Rebate file has no recognizable identifier column. Columns found:", Object.keys(rows[0]));
    }

    persistPricingDatabase();
    updateMemoryDisplay();
    renderDbPreview();
    executeSearch();
    return { flaggedCount, failedMatchCount, noIdColumnCount };
}

function processNoRebateCSV() {
    if (pricingDatabase.length === 0) return showToast("The price list is still loading or unavailable.", "error", 5000);
    if (typeof XLSX === 'undefined') return alert("Error: xlsx.min.js is missing!");
    const nrFileInput = document.getElementById('nrFileInput');
    if (!nrFileInput.files.length) return alert("Select a No-Rebate file.");

    const nrStatus = document.getElementById('nrUploadStatus');
    nrStatus.innerText = "Scanning..."; nrStatus.style.opacity = "1";

    function ingestNoRebateRows(rows) {
        const { flaggedCount, failedMatchCount, noIdColumnCount } = applyNoRebateRows(rows);
        if (rows.length > 0 && noIdColumnCount === rows.length) {
            nrStatus.innerHTML = `No SKU/Part/Product ID column recognized - check console`;
        } else {
            nrStatus.innerHTML = `Locked: ${flaggedCount} | Unmatched: ${failedMatchCount}`;
        }
        nrStatus.className = flaggedCount > 0 ? "status-badge status-success" : "status-badge status-error";
    }

    const file = nrFileInput.files[0];
    const extension = file.name.toLowerCase().split('.').pop();

    if (extension === 'xlsx' || extension === 'xls') {
        const reader = new FileReader();
        reader.onload = function (e) {
            try {
                const workbook = XLSX.read(e.target.result, { type: 'array' });
                const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
                const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '', raw: false, blankrows: false });
                ingestNoRebateRows(rows);
            } catch (err) {
                console.error("Failed to parse Excel file " + file.name, err);
                nrStatus.innerHTML = "Failed to parse Excel file";
                nrStatus.className = "status-badge status-error";
            }
        };
        reader.onerror = function () {
            console.error("Failed to read file " + file.name);
            nrStatus.innerHTML = "Failed to read file";
            nrStatus.className = "status-badge status-error";
        };
        reader.readAsArrayBuffer(file);
    } else {
        Papa.parse(file, {
            header: true, skipEmptyLines: true,
            complete: function (results) { ingestNoRebateRows(results.data); }
        });
    }
}

// --- Database & UI Helpers ---
function clearMemory() {
    if (confirm("CRITICAL WARNING: This will permanently wipe your saved pricing database from the browser's memory. Are you sure?")) {
        localStorage.removeItem('pricingDB');
        pricingDatabase = [];
        storedPriceListFileName = '';
        currentQuote = [];
        saveCart();
        const nrStatus = document.getElementById('nrUploadStatus');
        if (nrStatus) {
            nrStatus.innerText = "Awaiting cross-reference...";
            nrStatus.className = "status-badge";
        }
        updatePriceListStatus('Stored price list cleared. It will load automatically on the next page open.');
        updateMemoryDisplay();
        updateCatalogFilterButtons();
        renderDbPreview();
        renderUI();
        executeSearch();
    }
}

function clearNoRebateSkus() {
    const nrCount = pricingDatabase.filter(item => item.isNoRebate).length;
    if (nrCount === 0) return showToast("No No-Rebate SKUs found in the database", "error", 5000);

    if (confirm(`This will remove ${nrCount} No-Rebate SKU(s) from the catalog, keeping everything else. Are you sure?`)) {
        pricingDatabase = pricingDatabase.filter(item => !item.isNoRebate);
        persistPricingDatabase();
        const nrStatus = document.getElementById('nrUploadStatus');
        if (nrStatus) {
            nrStatus.innerText = "Awaiting cross-reference...";
            nrStatus.className = "status-badge";
        }
        updateMemoryDisplay();
        updateCatalogFilterButtons();
        renderDbPreview();
        renderUI();
        executeSearch();
        showToast(`Removed ${nrCount} No-Rebate SKU(s)`, "success", 5000);
    }
}
