'use strict';

// --- Basket Management Logic ---

function persistCurrentBasketState() {
    localStorage.setItem('currentBasketId', currentBasketId);
    localStorage.setItem('currentBasketName', currentBasketName);
}

function setCurrentBasketName(value) {
    currentBasketName = value.trim() || "Untitled Quote";
    localStorage.setItem('currentBasketName', currentBasketName);
}

function saveCurrentBasket() {
    if (currentQuote.length === 0) return; // Don't save empty baskets

    const basketName = document.getElementById('basketNameInput').value.trim() || "Untitled Quote";
    setCurrentBasketName(basketName);

    // Check if we are updating an existing basket or making a new one
    const existingIndex = savedBaskets.findIndex(b => b.id === currentBasketId);
    
    const basketData = {
        id: currentBasketId,
        name: basketName,
        items: JSON.parse(JSON.stringify(currentQuote)), // Deep copy the cart
        updatedAt: Date.now()
    };

    if (existingIndex > -1) {
        savedBaskets[existingIndex] = basketData; // Update existing
    } else {
        savedBaskets.push(basketData); // Save new
    }

    localStorage.setItem('savedQuotesDatabase', JSON.stringify(savedBaskets));
    renderSavedBaskets();
}

function loadBasket(basketId) {
    const basket = savedBaskets.find(b => b.id === basketId);
    if (!basket) return;

    currentBasketId = basket.id;
    currentBasketName = basket.name;
    document.getElementById('basketNameInput').value = basket.name;
    persistCurrentBasketState();

    // Replace the active cart with the saved items
    currentQuote = JSON.parse(JSON.stringify(basket.items));
    saveCart(); // Sync to your existing local storage
    renderUI();
    renderSavedBaskets(); // Re-render the list so the newly active basket gets highlighted
    showToast(`Loaded: ${basket.name}`, 'success');
}

function duplicateBasket(basketId, event) {
    event.stopPropagation(); // Prevents the click from triggering loadBasket

    const basket = savedBaskets.find(b => b.id === basketId);
    if (!basket) return;

    savedBaskets.push({
        id: Date.now().toString(),
        name: `${basket.name} (Copy)`,
        items: JSON.parse(JSON.stringify(basket.items)),
        updatedAt: Date.now()
    });

    localStorage.setItem('savedQuotesDatabase', JSON.stringify(savedBaskets));
    renderSavedBaskets();
    showToast(`Duplicated: ${basket.name}`, 'success');
}

function deleteBasket(basketId, event) {
    event.stopPropagation(); // Prevents the click from triggering loadBasket
    
    if (confirm("Are you sure you want to delete this saved quote?")) {
        savedBaskets = savedBaskets.filter(b => b.id !== basketId);
        selectedBasketIds.delete(basketId);
        localStorage.setItem('savedQuotesDatabase', JSON.stringify(savedBaskets));
        renderSavedBaskets();
        
        // If they delete the basket they are currently looking at, wipe the screen
        if (currentBasketId === basketId) {
            startNewBasket();
        }
    }
}

function toggleBasketSelection(basketId, event) {
    event.stopPropagation(); // Prevents the click from triggering loadBasket
    if (selectedBasketIds.has(basketId)) selectedBasketIds.delete(basketId);
    else selectedBasketIds.add(basketId);
    renderSavedBaskets();
}

function toggleSelectAllBaskets(event) {
    event.stopPropagation();
    const searchInput = document.getElementById('basketSearchInput');
    const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const visibleBaskets = savedBaskets.filter(b => !searchTerm || b.name.toLowerCase().includes(searchTerm));

    if (visibleBaskets.every(b => selectedBasketIds.has(b.id))) {
        visibleBaskets.forEach(b => selectedBasketIds.delete(b.id));
    } else {
        visibleBaskets.forEach(b => selectedBasketIds.add(b.id));
    }
    renderSavedBaskets();
}

function deleteSelectedBaskets() {
    if (selectedBasketIds.size === 0) return;

    if (confirm(`Are you sure you want to delete ${selectedBasketIds.size} selected quote(s)?`)) {
        const deletingCurrent = selectedBasketIds.has(currentBasketId);
        savedBaskets = savedBaskets.filter(b => !selectedBasketIds.has(b.id));
        selectedBasketIds.clear();
        localStorage.setItem('savedQuotesDatabase', JSON.stringify(savedBaskets));
        renderSavedBaskets();

        if (deletingCurrent) startNewBasket();
    }
}

function startNewBasket() {
    currentBasketId = Date.now().toString() + Math.random().toString(36).slice(2, 7);
    currentBasketName = getNextQuoteName();
    document.getElementById('basketNameInput').value = currentBasketName;
    persistCurrentBasketState();
    clearCart(); // Your existing function
    renderSavedBaskets();
}

function calculateBasketTotal(items) {
    return items.reduce((sum, item) => sum + computeItemTotals(item).lineTotal, 0);
}

function exportSavedBaskets() {
    const basketsToExport = selectedBasketIds.size > 0
        ? savedBaskets.filter(b => selectedBasketIds.has(b.id))
        : savedBaskets;

    if (basketsToExport.length === 0) {
        showToast('No saved quotes to export', 'error');
        return;
    }
    const blob = new Blob([JSON.stringify(basketsToExport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = getSavedQuotesExportFilename(basketsToExport);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`${basketsToExport.length} saved quote(s) exported`, 'success');
}

function getSavedQuotesExportFilename(baskets, date = new Date()) {
    if (baskets.length === 1) {
        const quoteName = sanitizeExportFilename(baskets[0].name);
        if (quoteName) return `${quoteName}.json`;
    }

    const pad = value => String(value).padStart(2, '0');
    const timestamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
        `_${pad(date.getHours())}-${pad(date.getMinutes())}`;
    return `Saved Quotes (${baskets.length}) ${timestamp}.json`;
}

function sanitizeExportFilename(value) {
    return String(value || '')
        .trim()
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
        .replace(/[. ]+$/g, '');
}

function importSavedBaskets(file) {
    if (!file) return;
    const inputEl = document.getElementById('importBasketsInput');
    const clearInput = () => {
        if (inputEl) inputEl.value = '';
    };

    const reader = new FileReader();
    reader.onload = () => {
        let imported;
        try {
            imported = JSON.parse(reader.result);
        } catch (error) {
            console.error('Failed to parse the saved-quote export.', error);
            showToast('Failed to import: the file is not valid JSON.', 'error');
            clearInput();
            return;
        }

        if (!Array.isArray(imported) || imported.length === 0 ||
            imported.some(basket => !isValidImportedBasket(basket))) {
            showToast('Failed to import: the file does not contain valid saved quotes.', 'error');
            clearInput();
            return;
        }

        const importedBaskets = imported.map(basket => ({
            id: Date.now().toString() + Math.random().toString(36).slice(2, 7),
            name: typeof basket.name === 'string' && basket.name.trim() ? basket.name.trim() : 'Imported Quote',
            items: basket.items,
            updatedAt: Number.isFinite(Number(basket.updatedAt)) ? Number(basket.updatedAt) : Date.now()
        }));
        const updatedBaskets = [...savedBaskets, ...importedBaskets];
        try {
            localStorage.setItem('savedQuotesDatabase', JSON.stringify(updatedBaskets));
        } catch (error) {
            console.error('Failed to save imported quotes.', error);
            showToast('Failed to import: browser storage could not save the quotes.', 'error');
            clearInput();
            return;
        }

        savedBaskets = updatedBaskets;
        renderSavedBaskets();
        showToast(`Imported ${importedBaskets.length} quote(s)`, 'success');
        clearInput();
    };
    reader.onerror = () => {
        console.error('Failed to read the selected saved-quote file.', reader.error);
        showToast('Failed to import: the selected file could not be read.', 'error');
        clearInput();
    };
    reader.readAsText(file);
}

function isValidImportedBasket(basket) {
    if (!basket || typeof basket !== 'object' || Array.isArray(basket) ||
        !Array.isArray(basket.items) || basket.items.length === 0) {
        return false;
    }
    return basket.items.every(item => {
        if (!item || typeof item !== 'object' || Array.isArray(item) ||
            ((typeof item.name !== 'string' || !item.name.trim()) &&
                (typeof item.title !== 'string' || !item.title.trim()))) {
            return false;
        }
        const quantity = Number(item.qty);
        const basePrice = Number(item.csvDiscPrice);
        const extraDiscount = item.extraDiscPercent == null ? 0 : Number(item.extraDiscPercent);
        const validYearDiscounts = !item.isMultiYear ||
            (Array.isArray(item.yearDiscounts) && item.yearDiscounts.length === 3 &&
                item.yearDiscounts.every(value => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100));
        return Number.isFinite(quantity) && quantity >= 1 && Number.isFinite(basePrice) && basePrice >= 0 &&
            Number.isFinite(extraDiscount) && extraDiscount >= 0 && extraDiscount <= 100 && validYearDiscounts;
    });
}

function renderSavedBaskets() {
    const list = document.getElementById('savedBasketsList');
    list.innerHTML = '';

    // Drop selections for any quotes that no longer exist, then sync the bulk toolbar controls
    const validIds = new Set(savedBaskets.map(b => b.id));
    selectedBasketIds.forEach(id => { if (!validIds.has(id)) selectedBasketIds.delete(id); });

    const searchInput = document.getElementById('basketSearchInput');
    const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const visibleBaskets = savedBaskets.filter(b =>
        !searchTerm || getSavedBasketName(b).toLowerCase().includes(searchTerm)
    );

    const selectAllCheckbox = document.getElementById('selectAllBaskets');
    const selectedLabel = document.getElementById('selectedBasketsLabel');
    const deleteSelectedBtn = document.getElementById('deleteSelectedBasketsBtn');
    if (selectAllCheckbox) {
        selectAllCheckbox.checked = visibleBaskets.length > 0 && visibleBaskets.every(b => selectedBasketIds.has(b.id));
        selectAllCheckbox.disabled = visibleBaskets.length === 0;
    }
    if (selectedLabel) selectedLabel.textContent = selectedBasketIds.size > 0 ? `${selectedBasketIds.size} selected` : 'Select all';
    if (deleteSelectedBtn) deleteSelectedBtn.disabled = selectedBasketIds.size === 0;

    if (savedBaskets.length === 0) {
        list.innerHTML = '<li><span class="hint">No saved quotes yet.</span></li>';
        return;
    }
    if (visibleBaskets.length === 0) {
        list.innerHTML = '<li><span class="hint">No saved quotes match your search.</span></li>';
        return;
    }

    // Sort so the most recently updated quotes are at the top
    visibleBaskets.sort((a, b) => b.updatedAt - a.updatedAt).forEach(basket => {
        const li = document.createElement('li');
        li.style.cssText = `
            display: flex; justify-content: space-between; align-items: center;
            padding: 8px 12px; border: 1px solid var(--border-light);
            border-radius: var(--radius-md); background: var(--bg-card);
            cursor: pointer; transition: all 0.2s ease;
        `;
        
        // Highlight the active basket
        if (basket.id === currentBasketId) {
            li.style.borderColor = 'var(--brand-orange)';
            li.style.backgroundColor = 'var(--brand-orange-light)';
        }

        li.onclick = () => loadBasket(basket.id);
        
        li.innerHTML = `
            <input type="checkbox" onclick="toggleBasketSelection('${basket.id}', event)" ${selectedBasketIds.has(basket.id) ? 'checked' : ''}
                style="width: 16px; height: 16px; accent-color: var(--brand-orange); cursor: pointer; flex-shrink: 0; margin-right: 10px;">
            <div style="flex: 1; overflow: hidden;">
                <div style="font-weight: 600; font-size: 0.85rem; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; color: var(--brand-dark);">${escapeHtml(getSavedBasketName(basket))}</div>
                <div style="font-size: 0.7rem; color: var(--text-muted);">${basket.items.length} items &middot; ${formatINR(calculateBasketTotal(basket.items))}</div>
            </div>
            <div style="display: flex; gap: 2px;">
                <button class="btn-icon" onclick="duplicateBasket('${basket.id}', event)" title="Duplicate" style="padding: 4px;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                </button>
                <button class="btn-icon" onclick="deleteBasket('${basket.id}', event)" title="Delete" style="color: var(--danger); padding: 4px;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
            </div>
        `;
        list.appendChild(li);
    });
}

function getSavedBasketName(basket) {
    return typeof basket.name === 'string' ? basket.name : 'Imported Quote';
}