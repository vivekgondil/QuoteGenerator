'use strict';

// --- State Management ---
const savedPricingRecord = JSON.parse(localStorage.getItem('pricingDB')) || [];
let pricingDatabase = Array.isArray(savedPricingRecord) ? savedPricingRecord :
    (Array.isArray(savedPricingRecord.items) ? savedPricingRecord.items : []);
let storedPriceListFileName = !Array.isArray(savedPricingRecord) && typeof savedPricingRecord.fileName === 'string' ?
    savedPricingRecord.fileName : '';
const PRICE_LIST_SOURCE_PATH = 'Pricelist\\CHANNEL_PRICELIST_DEC_26.xlsx';
const NO_REBATE_SOURCE_PATH = 'Pricelist\\NON REBATED SKU 1CT OCT 2026.xlsx';
let currentQuote = JSON.parse(localStorage.getItem('quoteCart')) || [];
let currentSearchResults = [];
// Add this timer variable to the shared state
let searchTimeout = null;
let isSearchDropdownRequested = false;
let savedBaskets = JSON.parse(localStorage.getItem('savedQuotesDatabase')) || [];
let selectedBasketIds = new Set(); // Tracks checkbox selection for bulk export/delete (session-only, not persisted)
// Initialize this before the bootstrap invokes initApp to avoid a temporal-dead-zone error.
const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
let voiceRecognition = null;
let isVoiceListening = false;
// Consumed once on startup by populateDifferentiatorKeyOptions/updateCatalogFilterButtons to restore
// the catalog + "More Options" filter selections saved from the previous session.
let pendingFilterRestore = JSON.parse(localStorage.getItem('searchFilterState')) || null;
// Concepts we'd rather default the 3 filter facets to when the loaded price list has them,
// since they're the fields reps filter by most often. Each inner list is a set of aliases for
// the same concept, checked in priority order; falls back to the first 3 labels otherwise.
// Initialize this before the bootstrap invokes initApp; startup restores these facet defaults.
const PREFERRED_FACET_ALIASES = [
    ['billingplan', 'billingterm', 'billingcycle', 'billingtype', 'billingfrequency'],
    ['termduration', 'duration', 'contractterm', 'subscriptionterm', 'termlength', 'term'],
    ['segment', 'customersegment', 'marketsegment']
];
// Unsaved drafts do not consume a number; only saved "Quote N" names count.
function getNextQuoteName() {
    const highestNumber = savedBaskets.reduce((highest, basket) => {
        const match = /^Quote (\d+)$/i.exec(basket.name.trim());
        return match ? Math.max(highest, Number(match[1])) : highest;
    }, 0);
    return `Quote ${highestNumber + 1}`;
}

// Persisted so an in-progress quote keeps its id/name (and doesn't fork into a new entry) across reloads.
let currentBasketId = localStorage.getItem('currentBasketId') || Date.now().toString();
let currentBasketName = localStorage.getItem('currentBasketName') || getNextQuoteName();
localStorage.setItem('currentBasketId', currentBasketId);
localStorage.setItem('currentBasketName', currentBasketName);

let taxRate = parseFloat(localStorage.getItem('taxRate'));
if (isNaN(taxRate)) taxRate = 18;
let includeTax = localStorage.getItem('includeTax') === 'true';
let priceValidityDate = localStorage.getItem('priceValidityDate') || getDefaultMonthEndDate();
const DEFAULT_ADDITIONAL_CONDITIONS = `Commercial Disclaimer:
For any Annual / Monthly, Triennial / Annual orders, Microsoft DTP will remain fixed as applicable for the subscription term. Any additional Savex/distributor discount over DTP is linked to the prevailing Microsoft incentive structure and eligibility and may change during subsequent billing periods. If the applicable incentive is reduced, withdrawn, or the SKU becomes non-incentivized, the corresponding distributor discount may be reduced or become NIL.`;
const savedAdditionalConditions = localStorage.getItem('additionalConditions');
let additionalConditions = savedAdditionalConditions === null ? DEFAULT_ADDITIONAL_CONDITIONS : savedAdditionalConditions;
let multiYearSplitEnabled = localStorage.getItem('multiYearSplitEnabled') === 'true';

// --- Initialization (Fixed: Runs immediately instead of waiting for delayed DOM signal) ---
function initApp() {
    updateMemoryDisplay();
    updateCatalogFilterButtons();
    renderDbPreview();
    // toggleControlSidebar(); // Start with sidebar collapsed
    renderUI(); // Forces cart to load from localStorage immediately

    renderSavedBaskets();

    const basketNameInput = document.getElementById('basketNameInput');
    if (basketNameInput) basketNameInput.value = currentBasketName;

    const taxInput = document.getElementById('taxRate');
    if (taxInput) taxInput.value = taxRate;

    const taxCheck = document.getElementById('includeTax');
    if (taxCheck) taxCheck.checked = includeTax;

    const validityInput = document.getElementById('priceValidity');
    if (validityInput) validityInput.value = priceValidityDate;

    const conditionsInput = document.getElementById('additionalConditions');
    if (conditionsInput) conditionsInput.value = additionalConditions;

    const multiYearCheck = document.getElementById('multiYearSplitToggle');
    if (multiYearCheck) multiYearCheck.checked = multiYearSplitEnabled;

    initVoiceSearch();

    // Close autocomplete when clicking outside
    document.addEventListener('click', (e) => {
        const autocompleteList = document.getElementById('autocompleteResults');
        const searchInput = document.getElementById('searchName');
        if (autocompleteList && e.target !== searchInput && !autocompleteList.contains(e.target)) closeProductSearch();

        const filterPanel = document.getElementById('filterPanel');
        const filterToggleBtn = document.getElementById('filterToggleBtn');
        if (filterPanel && !filterPanel.contains(e.target) && !filterToggleBtn.contains(e.target)) {
            filterPanel.classList.remove('active');
        }
    });

    updateSearchControlsVisibility();
    window.addEventListener('scroll', updateSearchControlsVisibility, { passive: true });

    loadBundledPriceList();
}

// --- UI Toggles & Toasts ---
function updateSearchControlsVisibility() {
    const controls = document.querySelector('.search-controls');
    if (controls) controls.classList.toggle('is-scrolled', window.scrollY > 24);
}

function toggleControlSidebar() {
    document.getElementById('controlSidebar').classList.toggle('collapsed');
}

function openSettingsModal() {
    document.getElementById('settingsModal').classList.add('active');
}

function switchSidebarTab(tabName) {
    document.querySelectorAll('.sidebar-tab-btn').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tabName));
    document.querySelectorAll('.sidebar-tab-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.tabPanel === tabName));
}

function openDatabaseModal() {
    const modal = document.getElementById('databaseModal');
    if (modal) modal.classList.add('active');
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('active');
}

function showToast(message, type = 'default', timeout = 3000) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    if (type === 'error') toast.style.background = '#dc2626';
    else if (type === 'success') toast.style.background = '#10b981';
    else toast.style.background = 'var(--brand-dark)';

    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), timeout);
}
