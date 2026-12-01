'use strict';

async function exportQuoteToExcel() {
    if (currentQuote.length === 0) {
        showToast('Cart is empty', 'error');
        return;
    }

    const exportButton = document.getElementById('exportExcelBtn');
    if (exportButton) exportButton.disabled = true;

    try {
        if (typeof XLSX === 'undefined' || typeof XLSX.write !== 'function') {
            throw new Error('The Excel export library is unavailable.');
        }

        const workbook = XLSX.read(await fetchProjectWorkbook(PRICE_LIST_SOURCE_PATH), {
            type: 'array',
            cellStyles: true,
            cellFormula: true
        });
        if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
            throw new Error('The price list contains no worksheets.');
        }

        const layouts = new Map(workbook.SheetNames.map(sheetName => [
            sheetName,
            getExcelExportLayout(workbook.Sheets[sheetName])
        ]));
        const quoteRowsBySheet = new Map(workbook.SheetNames.map(sheetName => [sheetName, []]));

        currentQuote.forEach(item => {
            const catalogItem = findCatalogItemForExport(item);
            const sheetName = catalogItem.sourceSheet || item.sourceSheet;
            const layout = layouts.get(sheetName);
            if (!layout) {
                throw new Error(`The price list sheet for "${item.title || item.name}" was not found.`);
            }

            const sourceRow = findCatalogRowForExport(workbook.Sheets[sheetName], layout, catalogItem, item);
            const cells = [];
            for (let column = layout.range.s.c; column <= layout.range.e.c; column++) {
                const sourceCell = workbook.Sheets[sheetName][XLSX.utils.encode_cell({ r: sourceRow, c: column })];
                cells.push(sourceCell ? { ...sourceCell } : null);
            }

            const totals = computeItemTotals(item);
            const lines = totals.isMultiYear
                ? totals.yearPrices.map((unitPrice, yearIndex) => ({
                    unitPrice,
                    yearLabel: `Year ${yearIndex + 1}`,
                    extraDiscountPercent: item.isNoRebate ? 0 : item.yearDiscounts[yearIndex]
                }))
                : [{
                    unitPrice: totals.finalUnitPrice,
                    yearLabel: '',
                    extraDiscountPercent: item.isNoRebate ? 0 : item.extraDiscPercent
                }];

            lines.forEach(line => {
                quoteRowsBySheet.get(sheetName).push({
                    cells: cells.map(cell => cell ? { ...cell } : null),
                    item,
                    catalogItem,
                    yearLabel: line.yearLabel,
                    unitPrice: line.unitPrice,
                    extraDiscountPercent: line.extraDiscountPercent
                });
            });
        });

        workbook.SheetNames.forEach((sheetName, sheetIndex) => {
            const sheet = workbook.Sheets[sheetName];
            const layout = layouts.get(sheetName);
            const quoteRows = quoteRowsBySheet.get(sheetName);

            prepareExcelDiscountColumns(sheet, layout);

            Object.keys(sheet).forEach(address => {
                if (address[0] === '!' || !/^[A-Z]+[0-9]+$/i.test(address)) return;
                if (XLSX.utils.decode_cell(address).r > layout.headerRow) delete sheet[address];
            });

            quoteRows.forEach((quoteRow, rowOffset) => {
                const targetRow = layout.headerRow + rowOffset + 1;
                quoteRow.cells.forEach((cell, cellOffset) => {
                    if (cell) {
                        sheet[XLSX.utils.encode_cell({
                            r: targetRow,
                            c: layout.range.s.c + cellOffset
                        })] = cell;
                    }
                });
                applyQuoteValuesToExcelRow(sheet, layout, targetRow, quoteRow);
            });

            const lastRow = layout.headerRow + quoteRows.length;
            sheet['!ref'] = XLSX.utils.encode_range({
                s: { r: layout.range.s.r, c: layout.range.s.c },
                e: { r: lastRow, c: layout.effectiveDiscount }
            });
            if (sheet['!autofilter'] && sheet['!autofilter'].ref) {
                const filterRange = XLSX.utils.decode_range(sheet['!autofilter'].ref);
                filterRange.e.r = lastRow;
                filterRange.e.c = layout.effectiveDiscount;
                sheet['!autofilter'].ref = XLSX.utils.encode_range(filterRange);
            }
            updateExcelFilterName(workbook, sheetIndex, lastRow, layout.effectiveDiscount);
        });

        normalizeExcelStylesForWriting(workbook);
        const output = XLSX.write(workbook, {
            bookType: 'xlsx',
            type: 'array',
            cellStyles: true,
            compression: true
        });
        const quoteNameInput = document.getElementById('basketNameInput');
        const quoteName = (quoteNameInput && quoteNameInput.value) || currentBasketName || 'Quote';
        const safeQuoteName = quoteName.trim()
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
            .replace(/[. ]+$/g, '') || 'Quote';
        const blob = new Blob([output], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = `${safeQuoteName}.xlsx`;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
        showToast('Excel quote exported', 'success');
    } catch (error) {
        console.error('Failed to export the quote to Excel.', error);
        showToast(`Excel export failed: ${error.message || 'the workbook could not be created'}`, 'error', 8000);
    } finally {
        if (exportButton) exportButton.disabled = false;
    }
}

function getExcelExportLayout(sheet) {
    if (!sheet || !sheet['!ref']) throw new Error('A price list worksheet has no data range.');

    const range = XLSX.utils.decode_range(sheet['!ref']);
    const headerRow = range.s.r;
    const columns = {};
    for (let column = range.s.c; column <= range.e.c; column++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: headerRow, c: column })];
        const header = normalizeExcelHeader(cell && cell.v);
        if (header) columns[header] = column;
    }

    const findColumn = (...aliases) => {
        for (const alias of aliases) {
            if (columns[alias] != null) return columns[alias];
        }
        return null;
    };
    const layout = {
        range,
        headerRow,
        title: findColumn('skutitle', 'producttitle', 'productname', 'description'),
        productId: findColumn('productid'),
        skuId: findColumn('skuid', 'sku'),
        tags: findColumn('tags'),
        segment: findColumn('segment'),
        termDuration: findColumn('termduration'),
        billingPlan: findColumn('billingplan'),
        unitSell: findColumn('unitsellprice', 'unitsell', 'price'),
        discountedPrice: findColumn('discountedprice', 'discountprice'),
        quantity: findColumn('qty', 'quantity'),
        total: findColumn('total', 'exttotal'),
        discount: findColumn('extradiscount', 'extradiscountpercent', 'discountpercent', 'discountpercentage', 'discount')
    };
    const effectiveDiscountColumn = findColumn('effectivediscount', 'effectivediscountpercent');
    layout.effectiveDiscount = effectiveDiscountColumn == null ? range.e.c + 1 : effectiveDiscountColumn;
    if ([layout.title, layout.unitSell, layout.discountedPrice, layout.quantity, layout.total, layout.discount]
        .some(column => column == null)) {
        throw new Error('A price list worksheet is missing a required quote column.');
    }
    return layout;
}

function prepareExcelDiscountColumns(sheet, layout) {
    const extraDiscountHeaderAddress = XLSX.utils.encode_cell({
        r: layout.headerRow,
        c: layout.discount
    });
    const extraDiscountHeader = sheet[extraDiscountHeaderAddress];
    if (extraDiscountHeader) {
        extraDiscountHeader.t = 's';
        extraDiscountHeader.v = 'Extra Discount %';
        delete extraDiscountHeader.f;
    }

    const effectiveDiscountHeaderAddress = XLSX.utils.encode_cell({
        r: layout.headerRow,
        c: layout.effectiveDiscount
    });
    const effectiveDiscountHeader = sheet[effectiveDiscountHeaderAddress]
        ? { ...sheet[effectiveDiscountHeaderAddress] }
        : extraDiscountHeader
            ? { ...extraDiscountHeader }
            : { t: 's' };
    effectiveDiscountHeader.t = 's';
    effectiveDiscountHeader.v = 'Effective Discount %';
    delete effectiveDiscountHeader.f;
    sheet[effectiveDiscountHeaderAddress] = effectiveDiscountHeader;

    const columns = sheet['!cols'] || (sheet['!cols'] = []);
    const sourceWidth = columns[layout.discount] || {};
    const existingWidth = columns[layout.effectiveDiscount] || {};
    columns[layout.effectiveDiscount] = {
        ...sourceWidth,
        ...existingWidth,
        wch: Math.max(Number(sourceWidth.wch) || 0, Number(existingWidth.wch) || 0, 18)
    };
}

function findCatalogItemForExport(item) {
    if (item.catalogItemId != null) {
        const byId = pricingDatabase.find(candidate => String(candidate.id) === String(item.catalogItemId));
        if (byId) return byId;
    }

    const sameName = pricingDatabase.filter(candidate =>
        candidate.name === item.name &&
        (!item.sourceFile || candidate.sourceFile === item.sourceFile) &&
        (!item.sourceSheet || candidate.sourceSheet === item.sourceSheet)
    );
    if (sameName.length === 1) return sameName[0];

    const fields = ['productId', 'skuId', 'title', 'segment', 'tags', 'termDuration', 'billingPlan'];
    const matches = pricingDatabase.filter(candidate => {
        if (item.sourceFile && candidate.sourceFile && candidate.sourceFile !== item.sourceFile) return false;
        if (item.sourceSheet && candidate.sourceSheet !== item.sourceSheet) return false;
        return fields.every(field => !item[field] || sameExcelValue(candidate[field], item[field]));
    });
    if (matches.length === 1) return matches[0];
    if (matches.length === 0) {
        throw new Error(`"${item.title || item.name}" is no longer available in the loaded price list.`);
    }
    throw new Error(`"${item.title || item.name}" matches multiple price list products; remove and re-add it before exporting.`);
}

function findCatalogRowForExport(sheet, layout, catalogItem, quoteItem) {
    const matchesRow = row => {
        const fields = [
            ['title', catalogItem.title || quoteItem.title],
            ['productId', catalogItem.productId || quoteItem.productId],
            ['skuId', catalogItem.skuId || quoteItem.skuId],
            ['tags', catalogItem.tags || quoteItem.tags],
            ['segment', catalogItem.segment || quoteItem.segment],
            ['termDuration', catalogItem.termDuration || quoteItem.termDuration],
            ['billingPlan', catalogItem.billingPlan || quoteItem.billingPlan],
            ['unitSell', catalogItem.unitSell || quoteItem.unitSell],
            ['discountedPrice', catalogItem.csvDiscPrice || quoteItem.csvDiscPrice]
        ];
        return fields.every(([field, expected]) => {
            const column = layout[field];
            if (column == null || expected == null || expected === '') return true;
            const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
            if (field === 'unitSell' || field === 'discountedPrice') {
                const actualPrice = Number(cell && cell.v);
                const expectedPrice = Number(expected);
                return Number.isFinite(actualPrice) && Number.isFinite(expectedPrice) &&
                    Math.round(actualPrice * 100) === Math.round(expectedPrice * 100);
            }
            return sameExcelValue(cell && cell.v, expected);
        });
    };

    const sourceRow = Number(catalogItem.sourceRow || quoteItem.sourceRow);
    if (Number.isInteger(sourceRow) && sourceRow > layout.headerRow + 1) {
        const row = sourceRow - 1;
        if (row <= layout.range.e.r && matchesRow(row)) return row;
    }

    const matchingRows = [];
    for (let row = layout.headerRow + 1; row <= layout.range.e.r; row++) {
        if (matchesRow(row)) matchingRows.push(row);
    }
    if (matchingRows.length === 1) return matchingRows[0];
    if (matchingRows.length === 0) {
        throw new Error(`Could not find "${quoteItem.title || quoteItem.name}" in the price list template.`);
    }
    throw new Error(`Could not uniquely identify "${quoteItem.title || quoteItem.name}" in the price list template.`);
}

function applyQuoteValuesToExcelRow(sheet, layout, row, quoteRow) {
    const excelRow = row + 1;
    const cellAddress = column => XLSX.utils.encode_cell({ r: row, c: column });
    const getNumber = cell => {
        if (cell && typeof cell.v === 'number' && Number.isFinite(cell.v)) return cell.v;
        const parsed = Number(cell && cell.v);
        return Number.isFinite(parsed) ? parsed : NaN;
    };
    const unitSellCell = sheet[cellAddress(layout.unitSell)];
    const unitSell = getNumber(unitSellCell);
    if (!Number.isFinite(unitSell)) {
        throw new Error(`The unit sell price for "${quoteRow.item.title || quoteRow.item.name}" is not numeric.`);
    }
    if (unitSell === 0 && quoteRow.unitPrice !== 0) {
        throw new Error(`The unit sell price for "${quoteRow.item.title || quoteRow.item.name}" is zero.`);
    }

    const quantity = Math.max(1, Number(quoteRow.item.qty) || 1);
    const discount = unitSell === 0 ? 0 : (unitSell - quoteRow.unitPrice) / unitSell;
    const extraDiscount = Number(quoteRow.extraDiscountPercent || 0) / 100;
    setExcelNumber(sheet, cellAddress(layout.quantity), quantity);
    setExcelNumber(sheet, cellAddress(layout.discount), extraDiscount);
    sheet[cellAddress(layout.discount)].z = '0.00%';
    const effectiveDiscountAddress = cellAddress(layout.effectiveDiscount);
    if (!sheet[effectiveDiscountAddress]) {
        const sourceDiscountCell = sheet[cellAddress(layout.discount)];
        sheet[effectiveDiscountAddress] = sourceDiscountCell
            ? { ...sourceDiscountCell }
            : { t: 'n' };
    }
    setExcelNumber(sheet, effectiveDiscountAddress, discount);
    sheet[effectiveDiscountAddress].z = '0.00%';
    if (quoteRow.yearLabel) {
        const titleCell = sheet[cellAddress(layout.title)] || { t: 's' };
        titleCell.t = 's';
        titleCell.v = `${quoteRow.catalogItem.title || quoteRow.item.title || quoteRow.item.name} (${quoteRow.yearLabel})`;
        delete titleCell.f;
        sheet[cellAddress(layout.title)] = titleCell;
    }

    const discountedAddress = cellAddress(layout.discountedPrice);
    const totalAddress = cellAddress(layout.total);
    const unitSellColumn = XLSX.utils.encode_col(layout.unitSell);
    const discountColumn = XLSX.utils.encode_col(layout.effectiveDiscount);
    const quantityColumn = XLSX.utils.encode_col(layout.quantity);
    const discountedColumn = XLSX.utils.encode_col(layout.discountedPrice);
    const discountedCell = sheet[discountedAddress] || { t: 'n' };
    discountedCell.t = 'n';
    discountedCell.v = quoteRow.unitPrice;
    discountedCell.f = `${unitSellColumn}${excelRow}-(${unitSellColumn}${excelRow}*${discountColumn}${excelRow})`;
    sheet[discountedAddress] = discountedCell;

    const totalCell = sheet[totalAddress] || { t: 'n' };
    totalCell.t = 'n';
    totalCell.v = quoteRow.unitPrice * quantity;
    totalCell.f = `${discountedColumn}${excelRow}*${quantityColumn}${excelRow}`;
    sheet[totalAddress] = totalCell;
}

function setExcelNumber(sheet, address, value) {
    const cell = sheet[address] || { t: 'n' };
    cell.t = 'n';
    cell.v = value;
    delete cell.f;
    sheet[address] = cell;
}

function normalizeExcelStylesForWriting(workbook) {
    workbook.SheetNames.forEach(sheetName => {
        const sheet = workbook.Sheets[sheetName];
        Object.keys(sheet).forEach(address => {
            if (address[0] === '!' || !sheet[address].s) return;
            const sourceStyle = sheet[address].s;
            const style = {};
            if (sourceStyle.fill) {
                style.fill = sourceStyle.fill;
            } else if (sourceStyle.patternType || sourceStyle.fgColor || sourceStyle.bgColor) {
                style.fill = {
                    patternType: sourceStyle.patternType || 'solid',
                    fgColor: sourceStyle.fgColor,
                    bgColor: sourceStyle.bgColor
                };
            }
            ['alignment', 'border', 'font', 'numFmt'].forEach(property => {
                if (sourceStyle[property] != null) style[property] = sourceStyle[property];
            });
            if (!style.numFmt && sheet[address].z && sheet[address].z !== 'General') {
                style.numFmt = sheet[address].z;
            }
            sheet[address].s = style;
        });
    });
}

function updateExcelFilterName(workbook, sheetIndex, lastRow, lastColumn) {
    const names = workbook.Workbook && workbook.Workbook.Names;
    if (!Array.isArray(names)) return;
    names.forEach(name => {
        if (name.Name !== '_xlnm._FilterDatabase' || Number(name.Sheet) !== sheetIndex) return;
        const match = /^(.*?)!\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(name.Ref || '');
        if (match) name.Ref = `${match[1]}!$${match[2]}$${match[3]}:$${XLSX.utils.encode_col(lastColumn)}$${lastRow + 1}`;
    });
}

function normalizeExcelHeader(value) {
    return String(value == null ? '' : value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function sameExcelValue(left, right) {
    if (left == null || left === '') return right == null || right === '';
    if (right == null || right === '') return false;
    if (typeof left === 'number' || typeof right === 'number') {
        const leftNumber = Number(left);
        const rightNumber = Number(right);
        if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
            return Math.abs(leftNumber - rightNumber) < 0.000001;
        }
    }
    return String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}
