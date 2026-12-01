'use strict';

// --- Formatters ---
function formatINR(number) {
    return "₹ " + number.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getDefaultMonthEndDate() {
    const now = new Date();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return monthEnd.toISOString().split('T')[0];
}

function formatDisplayDate(isoDate) {
    if (!isoDate) return '';
    const [year, month, day] = isoDate.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function formatProductName(item) {
    const details = getProductDetailData(item);
    return `<strong>${escapeHtml(details.title || item.name)}</strong>`;
}

function getProductDetailData(item) {
    let source = item;
    if (!item.differentiators && !item.rawSkuMatches) {
        const catalogItem = pricingDatabase.find(candidate => candidate.name === item.name);
        if (catalogItem) source = { ...catalogItem, ...item };
    }

    const details = {
        productId: source.productId || '',
        skuId: source.skuId || '',
        title: source.title || '',
        baseCost: source.csvDiscPrice,
        segment: source.segment || '',
        tags: source.tags || '',
        termDuration: source.termDuration || '',
        billingPlan: source.billingPlan || '',
        unitSell: source.unitSell
    };
    const differentiators = source.differentiators || [];
    const getDifferentiator = label => {
        const match = differentiators.find(field =>
            cleanStringForMatch(field.label) === cleanStringForMatch(label)
        );
        return match ? match.value : '';
    };

    if (!details.segment) details.segment = getDifferentiator('Segment');
    if (!details.tags) details.tags = getDifferentiator('Tags');
    if (!details.termDuration) details.termDuration = getDifferentiator('TermDuration');
    if (!details.billingPlan) details.billingPlan = getDifferentiator('BillingPlan');

    if (!details.productId || !details.skuId) {
        const compositeKey = (source.rawSkuMatches || []).find(key => key.includes('::'));
        if (compositeKey) {
            const [productId, skuId] = compositeKey.split('::');
            if (!details.productId) details.productId = productId.toUpperCase();
            if (!details.skuId) details.skuId = skuId.toUpperCase();
        }
    }

    return details;
}

function formatProductMetadata(item, includeUnitSellPrice = false, includeBaseCost = false) {
    const details = getProductDetailData(item);
    const fields = [
        details.productId,
        details.skuId,
        details.segment,
        details.tags,
        details.termDuration,
        details.billingPlan,
    ];
    if (includeBaseCost && details.baseCost != null) {
        fields.push(formatINR(details.baseCost));
    }
    if (includeUnitSellPrice && details.unitSell != null) {
        fields.push(formatINR(details.unitSell));
    }

    const values = fields
        .filter(value => value != null && String(value).trim() !== '')
        .map(value => escapeHtml(String(value)));
    return values.length ? `<span class="product-details">[${values.join(' | ')}]</span>` : '';
}

function parseMoneyString(str) {
    if (!str) return 0;
    const cleaned = parseFloat(str.toString().replace(/[^0-9.-]+/g, ""));
    return isNaN(cleaned) ? 0 : cleaned;
}

function cleanStringForMatch(str) {
    if (!str) return "";
    return str.toString().toLowerCase().replace(/[^a-z0-9]/g, '');
}

// CSP-style catalogs (e.g. Microsoft NCE) reuse the same short SkuId (1, 2, 3...) across
// hundreds of unrelated ProductIds, so SkuId only identifies a SKU when paired with its
// ProductId. Matching on SkuId alone causes unrelated products to collide (e.g. everything
// with "variant #1" gets treated as the same SKU). When both are present we combine them
// into one composite key; otherwise we fall back to whichever identifier is available.
function buildSkuMatchKeys(row, skuIdKey, productIdKey, partNumberKey) {
    const cleanSku = (skuIdKey && row[skuIdKey]) ? cleanStringForMatch(row[skuIdKey]) : "";
    const cleanProduct = (productIdKey && row[productIdKey]) ? cleanStringForMatch(row[productIdKey]) : "";
    const cleanPart = (partNumberKey && row[partNumberKey]) ? cleanStringForMatch(row[partNumberKey]) : "";

    const keys = [];
    if (cleanProduct && cleanSku) keys.push(cleanProduct + '::' + cleanSku);
    else if (cleanSku) keys.push(cleanSku);
    else if (cleanProduct) keys.push(cleanProduct);
    if (cleanPart) keys.push(cleanPart);
    return keys;
}

// Different source files label the same identifier column differently (e.g. "Part No",
// "MPN", "SKU Code"), so we match on a broad alias list instead of one exact header name.
function findIdColumnKey(keyMap, aliases) {
    for (const alias of aliases) {
        if (keyMap[alias]) return keyMap[alias];
    }
    const cleanKeys = Object.keys(keyMap);
    for (const alias of aliases) {
        const hit = cleanKeys.find(k => k.includes(alias));
        if (hit) return keyMap[hit];
    }
    return null;
}

const SKU_ID_ALIASES = ['skuid', 'sku', 'skucode', 'skunumber'];
const PRODUCT_ID_ALIASES = ['productid', 'itemnumber', 'itemcode', 'itemid', 'productcode'];
const PART_NUMBER_ALIASES = ['partnumber', 'partno', 'mpn', 'manufacturerpartnumber', 'vendorpartnumber', 'oempartnumber', 'materialnumber', 'materialno', 'modelnumber', 'catalognumber', 'catalogno'];