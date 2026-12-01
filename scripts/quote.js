'use strict';


function saveCart() {
    localStorage.setItem('quoteCart', JSON.stringify(currentQuote));
}
// --- Cart Adjustments ---
function updateQty(id, value) {
    const item = currentQuote.find(i => i.cartId === id);
    if (item) {
        item.qty = value;
        if (item.qty < 1) item.qty = 1;
        saveCart();
        renderUI();
    }
}

function setDiscount(id, value) {
    const item = currentQuote.find(i => i.cartId === id);
    if (item && !item.isNoRebate) {
        let num = parseFloat(value);
        if (isNaN(num) || num < 0) num = 0;
        if (num > 100) num = 100;
        item.extraDiscPercent = num;
        saveCart();
        renderUI();
    }
}

// Toggles a single cart line between one flat discount and a 3-year discount breakup (same qty, no SKU duplication).
function toggleMultiYear(id) {
    if (!multiYearSplitEnabled) return;
    const item = currentQuote.find(i => i.cartId === id);
    if (!item || item.isNoRebate) return;
    item.isMultiYear = !item.isMultiYear;
    if (item.isMultiYear && !item.yearDiscounts) {
        item.yearDiscounts = [item.extraDiscPercent, item.extraDiscPercent, item.extraDiscPercent];
    }
    saveCart();
    renderUI();
}

function setYearDiscount(id, yearIndex, value) {
    const item = currentQuote.find(i => i.cartId === id);
    if (item && !item.isNoRebate) {
        let num = parseFloat(value);
        if (isNaN(num) || num < 0) num = 0;
        if (num > 100) num = 100;
        if (!item.yearDiscounts) item.yearDiscounts = [0, 0, 0];
        item.yearDiscounts[yearIndex] = num;
        saveCart();
        renderUI();
    }
}

// Shared pricing math for the builder table, generated quote, and saved-basket totals.
function computeItemTotals(item) {
    const baseUnitPrice = item.csvDiscPrice;
    if (item.isMultiYear && Array.isArray(item.yearDiscounts)) {
        // Divide each year's final sell price by the number of years so the 3-year sum matches
        // the original total instead of charging the full qty at full price in every year.
        const numYears = item.yearDiscounts.length;
        const yearPrices = item.yearDiscounts.map(disc =>
            (item.isNoRebate ? baseUnitPrice : baseUnitPrice * (1 - (disc / 100))) / numYears
        );
        const lineTotal = item.qty * yearPrices.reduce((sum, p) => sum + p, 0);
        return { baseUnitPrice, isMultiYear: true, yearPrices, lineTotal };
    }
    const finalUnitPrice = item.isNoRebate ? baseUnitPrice : baseUnitPrice * (1 - (item.extraDiscPercent / 100));
    const lineTotal = finalUnitPrice * item.qty;
    return { baseUnitPrice, isMultiYear: false, finalUnitPrice, lineTotal };
}

function removeItem(id) {
    currentQuote = currentQuote.filter(i => i.cartId !== id);
    saveCart();
    renderUI();
}

function clearCart() {
    currentQuote = [];
    saveCart();
    renderUI();
    showToast('Quote cleared');
}

function setTaxRate(value) {
    let num = parseFloat(value);
    if (isNaN(num) || num < 0) num = 0;
    taxRate = num;
    localStorage.setItem('taxRate', String(taxRate));
}

function setIncludeTax(isChecked) {
    includeTax = isChecked;
    localStorage.setItem('includeTax', String(includeTax));
}

function setPriceValidity(value) {
    priceValidityDate = value || getDefaultMonthEndDate();
    localStorage.setItem('priceValidityDate', priceValidityDate);
}

function setAdditionalConditions(value) {
    additionalConditions = value;
    localStorage.setItem('additionalConditions', additionalConditions);
}

function setMultiYearSplitEnabled(isChecked) {
    multiYearSplitEnabled = isChecked;
    localStorage.setItem('multiYearSplitEnabled', String(multiYearSplitEnabled));
    renderUI();
}

function saveQuote() {
    if (currentQuote.length === 0) {
        showToast('Cart is empty', 'error');
        return;
    }
    saveCurrentBasket();
    showToast('Quote saved', 'success');
}

function generateQuote() {
    if (currentQuote.length === 0) {
        showToast('Cart is empty', 'error');
        return;
    }
    saveCurrentBasket();
    renderEmailTable();
    document.getElementById('outputModal').classList.add('active');
}

// --- UI Renderers ---
function renderUI() {
    const tbody = document.getElementById('builderBody');
    const tfoot = document.getElementById('builderFooter');
    tbody.innerHTML = '';
    tfoot.innerHTML = '';

    if (currentQuote.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"></path></svg>
            <p>Your quote is empty. Search above to add products.</p>
        </div></td></tr>`;
        return;
    }

    let grandTotal = 0;

    currentQuote.forEach(item => {
        const totals = computeItemTotals(item);
        grandTotal += totals.lineTotal;

        const nrTag = item.isNoRebate ? '<span class="badge badge-nr">NR</span>' : '';
        const disableInput = item.isNoRebate ? 'disabled title="Discounts locked"' : '';
        // Keep the "Use single discount" revert option visible even if the feature is later disabled in Settings, so existing split items stay editable.
        const multiYearBtn = (item.isNoRebate || !(multiYearSplitEnabled || item.isMultiYear)) ? '' : `<button type="button" class="link-btn" onclick="toggleMultiYear(${item.cartId})">${item.isMultiYear ? 'Use single discount' : 'Split into 3 years'}</button>`;

        let discCell, priceCell;
        if (totals.isMultiYear) {
            discCell = `
                <div class="year-disc-stack">
                    ${item.yearDiscounts.map((disc, i) => `
                        <div class="disc-wrapper">
                            <span class="year-label">Y${i + 1}</span>
                            <input type="number" min="0" max="100" step="0.25" value="${disc}" aria-label="Year ${i + 1} discount percentage" onchange="setYearDiscount(${item.cartId}, ${i}, this.value)" ${disableInput}>
                            <span style="font-size: 11px; color: var(--text-muted);">%</span>
                        </div>
                    `).join('')}
                </div>
            `;
            priceCell = `
                <div class="year-disc-stack">
                    ${totals.yearPrices.map((price, i) => `<div style="text-align: right;">Y${i + 1}: ${formatINR(price)}</div>`).join('')}
                </div>
            `;
        } else {
            discCell = `
                <div style="display: flex; justify-content: center;">
                    <div class="disc-wrapper">
                        <input type="number" min="0" max="100" step="0.25" value="${item.extraDiscPercent}" aria-label="Extra discount percentage" onchange="setDiscount(${item.cartId}, this.value)" ${disableInput}>
                        <span style="font-size: 11px; color: var(--text-muted);">%</span>
                    </div>
                </div>
            `;
            priceCell = `<span style="font-weight: 600; color: var(--brand-dark);">${formatINR(totals.finalUnitPrice)}</span>`;
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="product-cell">
                <div>${formatProductName(item)} ${nrTag}</div>
                ${formatProductMetadata(item)}
                ${multiYearBtn}
            </td>
            <td class="discount-cell" data-label="Disc">${discCell}</td>
            <td class="final-sell-cell" data-label="Sell" style="text-align: right;">${priceCell}</td>
            <td class="quantity-cell" data-label="Qty">
                <div style="display: flex; justify-content: center;">
                    <div class="disc-wrapper">
                        <input type="number" class="qty-input" aria-label="Quantity" style="width: ${Math.max(String(item.qty).length + 2, 4)}ch;" value="${item.qty}" onchange="updateQty(${item.cartId}, this.value)" oninput="this.style.width = Math.max(this.value.length + 2, 4) + 'ch'">
                    </div>
                </div>
            </td>
            <td class="total-cell" data-label="Total" style="text-align: right; font-weight: 700;">${formatINR(totals.lineTotal)}${totals.isMultiYear ? '<div style="font-size: 10px; font-weight: 400; color: var(--text-muted);">3-yr total</div>' : ''}</td>
            <td class="remove-cell" style="text-align: center;">
                <button class="btn-icon" onclick="removeItem(${item.cartId})" aria-label="Remove item" title="Remove item">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });

    const footerRow = document.createElement('tr');
    footerRow.innerHTML = `
        <td colspan="3"></td>
        <td style="text-align: right; font-weight: 700;">Grand Total</td>
        <td style="text-align: right; font-weight: 700; color: var(--brand-dark);">${formatINR(grandTotal)}</td>
        <td></td>
    `;
    tfoot.appendChild(footerRow);
}

function renderEmailTable() {
    const outputArea = document.getElementById('emailOutputArea');
    if (currentQuote.length === 0) return;

    const conditionLines = additionalConditions.trim().split(/\r?\n/);
    const additionalConditionsHTML = additionalConditions.trim()
        ? `<strong>${escapeHtml(conditionLines[0])}</strong>${conditionLines.length > 1 ? `<br>${escapeHtml(conditionLines.slice(1).join('\n'))}` : ''}`
        : '';
    let rowsHTML = '';
    let grandTotal = 0;

    currentQuote.forEach(item => {
        const totals = computeItemTotals(item);
        grandTotal += totals.lineTotal;

        const productDetails = getProductDetailData(item);
        const displayDesc = escapeHtml(productDetails.title || item.title || item.name);
        const productId = escapeHtml(productDetails.productId);

        if (totals.isMultiYear) {
            totals.yearPrices.forEach((price, i) => {
                const yearTotal = price * item.qty;
                rowsHTML += `
                    <tr>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; overflow-wrap: anywhere;">${productId}</td>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; font-size: 13px;">${displayDesc} <span style="color: #888;">(Year ${i + 1})</span></td>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: right;">${formatINR(price)}</td>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: center;">${item.qty}</td>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: right; font-weight: bold;">${formatINR(yearTotal)}</td>
                    </tr>
                `;
            });
            return;
        }

        rowsHTML += `
            <tr>
                <td style="border: 1px solid #e6e6e6; padding: 10px; overflow-wrap: anywhere;">${productId}</td>
                <td style="border: 1px solid #e6e6e6; padding: 10px; font-size: 13px;">${displayDesc}</td>
                <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: right;">${formatINR(totals.finalUnitPrice)}</td>
                <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: center;">${item.qty}</td>
                <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: right; font-weight: bold;">${formatINR(totals.lineTotal)}</td>
            </tr>
        `;
    });

    const colSpanTotal = 4;
    const taxAmount = includeTax ? grandTotal * (taxRate / 100) : 0;
    const finalTotal = grandTotal + taxAmount;

    outputArea.innerHTML = `
        <div style="border-top: 1px dashed #ccc; border-bottom: 1px dashed #ccc; padding: 20px 0;">
            <table style="border-collapse: collapse; width: 100%; max-width: 900px; font-family: Arial, sans-serif; font-size: 13px;">
                <thead>
                    <tr>
                        <th style="border: 1px solid #e6e6e6; padding: 12px; background-color: #f8f9fa; text-align: left; color: #333;">Product ID</th>
                        <th style="border: 1px solid #e6e6e6; padding: 12px; background-color: #f8f9fa; text-align: left; color: #333;">Description</th>
                        <th style="border: 1px solid #e6e6e6; padding: 12px; background-color: #f8f9fa; text-align: right; color: #333;">Unit Price</th>
                        <th style="border: 1px solid #e6e6e6; padding: 12px; background-color: #f8f9fa; text-align: center; color: #333;">Qty</th>
                        <th style="border: 1px solid #e6e6e6; padding: 12px; background-color: #f8f9fa; text-align: right; color: #333;">Ext. Total</th>
                    </tr>
                </thead>
                <tbody>${rowsHTML}</tbody>
                <tfoot>
                    ${includeTax ? `
                    <tr>
                        <td colspan="${colSpanTotal}" style="border: 1px solid #e6e6e6; padding: 10px; text-align: right; background-color: #fff;"><strong>Subtotal:</strong></td>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: right; background-color: #fff; color: #333;"><strong>${formatINR(grandTotal)}</strong></td>
                    </tr>
                    <tr>
                        <td colspan="${colSpanTotal}" style="border: 1px solid #e6e6e6; padding: 10px; text-align: right; background-color: #fff;"><strong>Tax (${taxRate}%):</strong></td>
                        <td style="border: 1px solid #e6e6e6; padding: 10px; text-align: right; background-color: #fff; color: #333;"><strong>${formatINR(taxAmount)}</strong></td>
                    </tr>` : ''}
                    <tr>
                        <td colspan="${colSpanTotal}" style="border: 1px solid #e6e6e6; padding: 12px; text-align: right; background-color: #fff; font-size: 14px;"><strong>${includeTax ? 'Grand Total:' : 'Total:'}</strong></td>
                        <td style="border: 1px solid #e6e6e6; padding: 12px; text-align: right; background-color: #fff; color: #990000; font-size: 15px;"><strong>${formatINR(finalTotal)}</strong></td>
                    </tr>
                </tfoot>
            </table>
            <div style="max-width: 900px; margin-top: 16px; font-family: Arial, sans-serif; font-size: 13px; color: #333;">
                <p style="margin: 4px 0;"><strong>Price Validity:</strong> Valid until ${formatDisplayDate(priceValidityDate)}</p>
                ${!includeTax ? '<p style="margin: 4px 0;"><strong>Taxes:</strong> Taxes extra.</p>' : ''}
                ${additionalConditionsHTML ? `<p style="margin: 8px 0 4px; white-space: pre-wrap;">${additionalConditionsHTML}</p>` : ''}
            </div>
        </div>
    `;
}

function copyTable() {
    const outputArea = document.getElementById('emailOutputArea');
    try {
        const range = document.createRange();
        range.selectNodeContents(outputArea);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand('copy');
        selection.removeAllRanges();
        showToast("Table copied to clipboard!", "success");
    } catch (err) {
        showToast("Failed to copy table.", "error");
    }
}
