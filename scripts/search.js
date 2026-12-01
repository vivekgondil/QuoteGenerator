'use strict';


// --- Voice Search (Web Speech API) ---
// Hides the mic button entirely on browsers without speech recognition support (e.g. Firefox)
// instead of showing a control that would just fail silently when clicked.
function initVoiceSearch() {
    const voiceBtn = document.getElementById('voiceSearchBtn');
    if (!voiceBtn) return;
    if (!SpeechRecognitionCtor) {
        voiceBtn.style.display = 'none';
        return;
    }

    voiceRecognition = new SpeechRecognitionCtor();
    voiceRecognition.continuous = false;
    voiceRecognition.interimResults = false;
    voiceRecognition.lang = 'en-IN';

    voiceRecognition.onresult = (e) => {
        const searchInput = document.getElementById('searchName');
        searchInput.value = e.results[0][0].transcript;
        executeSearch();
        searchInput.focus();
    };
    voiceRecognition.onerror = (e) => {
        if (e.error !== 'aborted' && e.error !== 'no-speech') showToast('Voice search error: ' + e.error, 'error');
    };
    voiceRecognition.onend = () => setVoiceListening(false);
}

function setVoiceListening(listening) {
    isVoiceListening = listening;
    const voiceBtn = document.getElementById('voiceSearchBtn');
    if (voiceBtn) voiceBtn.classList.toggle('listening', listening);
}

function toggleVoiceSearch() {
    if (!voiceRecognition) return;
    if (isVoiceListening) {
        voiceRecognition.stop();
        return;
    }
    try {
        voiceRecognition.start();
        setVoiceListening(true);
    } catch (err) {
        console.error('Voice search failed to start', err);
    }
}

// Ranks a match so the most relevant products surface first: an exact/prefix hit on the
// product title beats a title hit, which beats a hit buried elsewhere in the blob (SKU code,
// publisher, etc.), with a small tie-breaker favoring shorter, more precise titles.
function computeMatchScore(item, searchTokens, squishedQuery) {
    const squishedTitle = (item.title || item.name).toLowerCase().replace(/[^a-z0-9]/g, '');
    const squishedBlob = item.searchBlob.replace(/[^a-z0-9]/g, '');

    let score = 0;
    if (squishedQuery) {
        if (squishedTitle === squishedQuery) score += 1000;
        else if (squishedTitle.startsWith(squishedQuery)) score += 500;
        else if (squishedTitle.includes(squishedQuery)) score += 250;
    }

    searchTokens.forEach(token => {
        const squishedToken = token.replace(/[^a-z0-9]/g, '');
        if (!squishedToken) return;
        if (squishedTitle.includes(squishedToken)) score += 50;
        else if (squishedBlob.includes(squishedToken)) score += 10;
    });

    score -= squishedTitle.length * 0.01;
    return score;
}

// --- Dynamic Search (Fixed Catalog Selection) ---
function isProductAlreadyInQuote(item) {
    return currentQuote.some(quoteItem => quoteItem.name === item.name);
}

function openProductSearch() {
    isSearchDropdownRequested = true;
    executeSearch();
}

function closeProductSearch() {
    isSearchDropdownRequested = false;
    clearTimeout(searchTimeout);
    const listEl = document.getElementById('autocompleteResults');
    if (listEl) listEl.classList.remove('active');
}

function executeSearch(immediate = false) {
    clearTimeout(searchTimeout);
    if (!isSearchDropdownRequested) return;

    searchTimeout = setTimeout(() => {
        if (!isSearchDropdownRequested) return;

        const rawInput = document.getElementById('searchName').value.toLowerCase().trim();
        const listEl = document.getElementById('autocompleteResults');
        const activeCatalog = document.getElementById('fileFilter').value;

        listEl.innerHTML = '';

        if (pricingDatabase.length === 0) {
            listEl.classList.remove('active');
            return;
        }

        // Avoid dumping the full catalog when the global search has no query or filters.
        const activeFilters = getActiveDifferentiatorFilters();
        if (!rawInput && activeCatalog === 'all' && activeFilters.length === 0) {
            currentSearchResults = [];
            listEl.innerHTML = '<li class="autocomplete-item"><span class="hint">Type to search products.</span></li>';
            listEl.classList.add('active');
            return;
        }

        let targetDB = activeCatalog !== 'all' ? pricingDatabase.filter(i => getCatalogId(i) === activeCatalog) : pricingDatabase;

        if (activeFilters.length > 0) {
            targetDB = targetDB.filter(item => activeFilters.every(f =>
                (item.differentiators || []).some(d => d.label === f.key && f.values.includes(d.value))
            ));
        }

        if (rawInput) {
            const searchTokens = rawInput.split(/\s+/);
            const squishedQuery = rawInput.replace(/[^a-z0-9]/g, '');
            currentSearchResults = targetDB.filter(item => {
                const squishedBlob = item.searchBlob.replace(/[^a-z0-9]/g, '');
                return searchTokens.every(token => {
                    const squishedToken = token.replace(/[^a-z0-9]/g, '');
                    return squishedToken === '' ? true : squishedBlob.includes(squishedToken);
                });
            })
                .map(item => ({ item, score: computeMatchScore(item, searchTokens, squishedQuery) }))
                .sort((a, b) => b.score - a.score)
                .slice(0, 50)
                .map(entry => entry.item);
        } else {
            // Provide a browsing preview if just selecting a catalog
            currentSearchResults = targetDB.slice(0, 50);
        }

        if (currentSearchResults.length === 0) {
            listEl.innerHTML = '<li class="autocomplete-item"><span class="hint">No matches found in this catalog.</span></li>';
        } else {
            currentSearchResults.forEach((item) => {
                const li = document.createElement('li');
                const existingQuoteItem = currentQuote.find(quoteItem => quoteItem.name === item.name);
                const isAlreadyInQuote = Boolean(existingQuoteItem);
                li.className = isAlreadyInQuote ? 'autocomplete-item is-added' : 'autocomplete-item';
                if (isAlreadyInQuote) li.setAttribute('aria-disabled', 'true');

                const nrTag = item.isNoRebate ? '<span class="badge badge-nr">NO REBATE</span>' : '';
                const addedTag = isAlreadyInQuote ? '<span class="badge badge-info">IN CART</span>' : '';

                li.innerHTML = `
                    <div class="autocomplete-item-main">
                        <div class="autocomplete-item-title">${formatProductName(item)} ${formatProductMetadata(item)} ${nrTag} ${addedTag}</div>
                    </div>
                `;

                const selectionControls = document.createElement('div');
                selectionControls.className = 'autocomplete-item-selection';

                const price = document.createElement('span');
                price.className = 'autocomplete-item-price';
                price.textContent = formatINR(item.unitSell);

                const quantityControl = document.createElement('label');
                quantityControl.className = 'autocomplete-quantity-control';
                quantityControl.appendChild(document.createTextNode('Qty'));

                const quantityInput = document.createElement('input');
                quantityInput.type = 'number';
                quantityInput.className = 'autocomplete-quantity';
                quantityInput.min = '1';
                quantityInput.step = '1';
                quantityInput.value = existingQuoteItem ? String(existingQuoteItem.qty) : '1';
                quantityInput.disabled = isAlreadyInQuote;
                quantityInput.setAttribute('aria-label', 'Quantity');
                quantityControl.appendChild(quantityInput);

                const addButton = document.createElement('button');
                addButton.type = 'button';
                addButton.className = 'btn btn-small autocomplete-add-btn';
                addButton.textContent = isAlreadyInQuote ? 'Added' : 'Add';
                addButton.disabled = isAlreadyInQuote;

                selectionControls.append(price, quantityControl, addButton);
                li.appendChild(selectionControls);

                const addSelectedItem = () => addSpecificItemToQuote(item, quantityInput.value);
                li.onclick = isAlreadyInQuote ? null : addSelectedItem;
                quantityControl.onclick = (event) => event.stopPropagation();
                if (!isAlreadyInQuote) {
                    addButton.onclick = (event) => {
                        event.stopPropagation();
                        addSelectedItem();
                    };
                }
                quantityInput.onkeydown = (event) => {
                    event.stopPropagation();
                    if (!isAlreadyInQuote && event.key === 'Enter') {
                        event.preventDefault();
                        addSelectedItem();
                    }
                };
                listEl.appendChild(li);
            });
        }

        listEl.classList.add('active');
    }, immediate ? 0 : 300);
}

function addSpecificItemToQuote(selectedItem, quantity = 1) {
    if (isProductAlreadyInQuote(selectedItem)) return;

    const parsedQuantity = Number(quantity);
    if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1) {
        showToast('Enter a whole-number quantity of at least 1.', 'error');
        return;
    }

    const defaultDisc = parseFloat(document.getElementById('defaultDiscount').value) || 0;

    currentQuote.push({
        cartId: Date.now(),
        catalogItemId: selectedItem.id,
        sourceFile: selectedItem.sourceFile,
        sourceSheet: selectedItem.sourceSheet,
        sourceRow: selectedItem.sourceRow,
        name: selectedItem.name,
        title: selectedItem.title || selectedItem.name,
        productId: selectedItem.productId,
        skuId: selectedItem.skuId,
        segment: selectedItem.segment,
        tags: selectedItem.tags,
        termDuration: selectedItem.termDuration,
        billingPlan: selectedItem.billingPlan,
        erp: selectedItem.erp,
        unitSell: selectedItem.unitSell,
        csvDiscPrice: selectedItem.csvDiscPrice,
        qty: parsedQuantity,
        isNoRebate: selectedItem.isNoRebate,
        extraDiscPercent: selectedItem.isNoRebate ? 0 : defaultDisc,
        isMultiYear: false,
        yearDiscounts: [defaultDisc, defaultDisc, defaultDisc]
    });

    saveCart();
    renderUI();

    if (isSearchDropdownRequested) executeSearch(true);
    showToast('Added to quote', 'success');
}
