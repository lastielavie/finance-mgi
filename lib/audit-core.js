// Inti logika Audit Mutasi BSI, dipindah dari tool Audit Pandora Stack.
//
// Modul ini murni: tidak menyentuh DOM, tidak menyimpan state, dan tidak
// memanggil jaringan. Halaman js/audit.js yang memegang state tab, pilihan
// manual, dan rendering. Angka dan aturan klasifikasi sengaja dipertahankan
// sama persis supaya hasil audit tidak berubah saat tool dipindah.

import { pastedStatementRegex } from './statement.js';

export function normalizeNumberParts(val) {
    if (val === null || val === undefined) return { value: NaN, decimals: 0 };

    let s = String(val)
        .replace(/Rp/gi, '')
        .replace(/\s/g, '')
        .replace(/[^0-9,.-]/g, '');

    if (!s) return { value: NaN, decimals: 0 };

    const isNegative = s.includes('-');
    s = s.replace(/-/g, '');

    const commaCount = (s.match(/,/g) || []).length;
    const dotCount = (s.match(/\./g) || []).length;
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');

    let decimalSep = null;

    if (commaCount && dotCount) {
        decimalSep = lastComma > lastDot ? ',' : '.';
    } else if (commaCount) {
        const parts = s.split(',');
        const last = parts[parts.length - 1];
        const allThousands = parts.length > 1 && parts.slice(1).every(part => part.length === 3);
        decimalSep = allThousands ? null : (last.length <= 2 ? ',' : null);
    } else if (dotCount) {
        const parts = s.split('.');
        const last = parts[parts.length - 1];
        const allThousands = parts.length > 1 && parts.slice(1).every(part => part.length === 3);
        decimalSep = allThousands ? null : (last.length <= 2 ? '.' : null);
    }

    let normalized = s;
    let decimals = 0;

    if (decimalSep) {
        const idx = s.lastIndexOf(decimalSep);
        decimals = Math.max(0, s.length - idx - 1);
        const intPart = s.slice(0, idx).replace(/[,.]/g, '') || '0';
        const decPart = s.slice(idx + 1).replace(/[,.]/g, '');
        normalized = `${intPart}.${decPart}`;
    } else {
        normalized = s.replace(/[,.]/g, '');
    }

    const value = parseFloat((isNegative ? '-' : '') + normalized);
    return { value, decimals };
}

export function fmtIndo(num) {
    const { value, decimals } = normalizeNumberParts(num);
    if (Number.isNaN(value)) return String(num || '');
    return value.toLocaleString('id-ID', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    });
}

export function parseNum(num) {
    return normalizeNumberParts(num).value;
}

export function parseManual(val) {
    if (!val) return NaN;
    return parseNum(val);
}

export function formatCurrency(num, { decimals = 2, currency = false } = {}) {
    const opts = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
    if (currency) {
        opts.style = 'currency';
        opts.currency = 'IDR';
    }
    return new Intl.NumberFormat('id-ID', opts).format(num);
}

// Nilai siap tempel ke Excel: "Rp 1.234,50" -> "1234.50", "0" -> "".
export function normalizeClipboardAmount(value) {
    if (value === null || value === undefined) return '';

    let text = String(value)
        .replace(/Rp/gi, '')
        .replace(/\s/g, '')
        .replace(/[^0-9,.-]/g, '');
    if (!text) return '';

    const isNegative = text.includes('-');
    text = text.replace(/-/g, '');

    const commaCount = (text.match(/,/g) || []).length;
    const dotCount = (text.match(/\./g) || []).length;
    let decimalSeparator = null;

    if (commaCount && dotCount) {
        decimalSeparator = text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.';
    } else if (commaCount) {
        const parts = text.split(',');
        const allThousands = parts.length > 1 && parts.slice(1).every(part => part.length === 3);
        decimalSeparator = allThousands ? null : (parts[parts.length - 1].length <= 2 ? ',' : null);
    } else if (dotCount) {
        const parts = text.split('.');
        const allThousands = parts.length > 1 && parts.slice(1).every(part => part.length === 3);
        decimalSeparator = allThousands ? null : (parts[parts.length - 1].length <= 2 ? '.' : null);
    }

    let integerPart = text;
    let decimalPart = '';
    if (decimalSeparator) {
        const index = text.lastIndexOf(decimalSeparator);
        integerPart = text.slice(0, index);
        decimalPart = text.slice(index + 1).replace(/[,.]/g, '');
    }

    integerPart = integerPart.replace(/[,.]/g, '').replace(/^0+(?=\d)/, '') || '0';
    decimalPart = decimalPart.replace(/0+$/, '');
    return `${isNegative ? '-' : ''}${integerPart}${decimalPart ? `.${decimalPart}` : ''}`;
}

export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseAuditText(text) {
    const txs = [];
    let match;
    pastedStatementRegex.lastIndex = 0;
    while ((match = pastedStatementRegex.exec(text))) {
        txs.push({
            dt: match[1],
            ft: match[2],
            desc: match[3].replace(/\s+/g, ' ').trim(),
            cur: match[4],
            typ: match[6].toUpperCase(),
            bal: match[7],
            nAmt: parseNum(match[5]),
            iAmt: fmtIndo(match[5]),
            rawMatch: match[0]
        });
    }
    return txs;
}

// Tiap periode = hari d1 + hari berikutnya d2 (overflow). Periode berikutnya
// memakai d2 sebagai d1, misal [5,6,7,8] -> (5,6) (6,7) (7,8).
export function buildPeriods(rawTxs) {
    const transactions = rawTxs.map((tx, index) => ({ ...tx, id: index }));
    const dates = [...new Set(transactions.map(tx => tx.dt.split(/\s+/)[0]))].sort();

    let periods;
    if (dates.length === 1) {
        periods = [{
            dates: [dates[0]],
            txs: transactions.filter(tx => tx.dt.split(/\s+/)[0] === dates[0])
        }];
    } else {
        periods = [];
        for (let index = 0; index < dates.length - 1; index += 1) {
            const pDates = [dates[index], dates[index + 1]];
            periods.push({
                dates: pDates,
                txs: transactions.filter(tx => pDates.includes(tx.dt.split(/\s+/)[0]))
            });
        }
    }

    return { transactions, periods };
}

export function periodLabel(period) {
    const days = period.dates.map(date => parseInt(date.split('-')[2], 10));
    const month = MONTH_SHORT[parseInt(period.dates[0].split('-')[1], 10) - 1] || '';
    return `${days.join('–')} ${month}`.trim();
}

export function isSettlementRateExact(net, netRate, roundedGross) {
    if (net === 0) return true;
    return Math.abs((net / netRate) - roundedGross) <= 0.01;
}

export function processAuditLogic(rawTxs, states) {
    const processed = rawTxs.map((tx, index) => ({
        ...tx,
        id: tx.id != null ? tx.id : index,
        balI: fmtIndo(tx.bal),
        qris: false,
        edc: false,
        ops: false,
        exC: false,
        exY: false,
        invalidQr: false,
        hiddenEdcD1: false
    }));

    const uniqueDates = [...new Set(processed.map(tx => tx.dt.split(/\s+/)[0]))].sort();
    let rawQris = 0;
    let rawEdc = 0;
    let totalOps = 0;
    let totalSetoran = 0;

    if (uniqueDates.length) {
        const d1 = uniqueDates[0];
        const d2 = uniqueDates[1] || null;

        processed.forEach((tx) => {
            const parts = tx.dt.split(/\s+/);
            const txDate = parts[0];
            const txTime = parts[1];
            const upper = tx.desc.toUpperCase();
            const compact = tx.desc.replace(/\s+/g, '');
            const isDay1Log = txDate === d1 || (txDate === d2 && txTime >= '22:00:00');
            const isNumericDescription = /^\d+$/.test(compact);
            const hasNetzme = upper.includes('NETZME');
            const hasTrf886 = /TRF DARI\s*-\s*886\s*-\s*MFLASH/.test(upper);
            const hasQrOrQris = /\b(QR|QRIS)\b/.test(upper);
            // NETZME dan "TRF Dari - 886 - MFlash" sama-sama acquirer QRIS:
            // settlement-nya masuk di d2. Yang muncul di d1 dianggap overflow
            // dari hari sebelumnya, kecuali di-override manual.
            const hasAcquirer = hasNetzme || hasTrf886;
            const isAcquirerD1 = hasAcquirer && txDate === d1;
            const isManualAcquirerQris = isAcquirerD1 && states.manualQrisNetzme.has(tx.id);
            tx.hiddenEdcD1 = isNumericDescription && txDate === d1;

            if (isNumericDescription && txDate === d2) {
                tx.edc = true;
                if (tx.typ === 'CR') rawEdc += tx.nAmt;
            }

            if (tx.typ === 'CR') {
                if (isAcquirerD1) tx.invalidQr = !isManualAcquirerQris;

                if (isManualAcquirerQris || (hasAcquirer && txDate === d2) || hasQrOrQris) {
                    tx.qris = true;
                    tx.exY = states.excYel.has(tx.id);
                    if (!tx.exY) rawQris += tx.nAmt;
                } else if (!tx.qris && !tx.edc && !isNumericDescription && !hasAcquirer && !hasQrOrQris && isDay1Log) {
                    tx.ops = true;
                    tx.exC = states.excCyan.has(tx.id);
                    if (!tx.exC && !states.incPink.has(tx.id)) totalOps += tx.nAmt;
                }
            }
            if (states.incPink.has(tx.id)) totalSetoran += tx.nAmt;
        });
    }

    const QRIS_NET_RATE = 0.993;
    const EDC_NET_RATE = 0.99;

    const qActRaw = rawQris / QRIS_NET_RATE;
    const qAct = Math.round(qActRaw);
    const qErr = !isSettlementRateExact(rawQris, QRIS_NET_RATE, qAct);

    const eActRaw = rawEdc / EDC_NET_RATE;
    const eAct = Math.round(eActRaw);
    const eErr = !isSettlementRateExact(rawEdc, EDC_NET_RATE, eAct);

    const actualQris = !Number.isNaN(states.qInp)
        ? { t: states.qInp, a: states.qInp - rawQris }
        : (qErr ? { t: NaN, a: NaN } : { t: qAct, a: qAct - rawQris });
    const actualEdc = !Number.isNaN(states.eInp)
        ? { t: states.eInp, a: states.eInp - rawEdc }
        : (eErr ? { t: NaN, a: NaN } : { t: eAct, a: eAct - rawEdc });

    let qrisAnnotated = false;
    let edcAnnotated = false;
    processed.forEach((tx) => {
        if (tx.qris && !tx.exY && !qrisAnnotated) {
            const errClass = (qErr && Number.isNaN(actualQris.t)) ? ' class="text-error"' : '';
            const valueText = Number.isNaN(actualQris.t) ? '(Pending)' : formatCurrency(actualQris.a);
            tx.desc += `<br><b${errClass}>ADMIN QRIS ${valueText}</b>`;
            qrisAnnotated = true;
        }
        if (states.manualQrisNetzme.has(tx.id)) {
            tx.desc += `<br><b>MANUAL QRIS ${tx.desc.toUpperCase().includes('NETZME') ? 'NETZME' : 'MFLASH'}</b>`;
        }
        if (tx.edc && !edcAnnotated) {
            const errClass = (eErr && Number.isNaN(actualEdc.t)) ? ' class="text-error"' : '';
            const valueText = Number.isNaN(actualEdc.t) ? '(Pending)' : formatCurrency(actualEdc.a);
            tx.desc += `<br><b${errClass}>ADMIN EDC ${valueText}</b>`;
            edcAnnotated = true;
        }
        if (tx.ops && !tx.exC && !states.incPink.has(tx.id)) tx.desc += '<br><b>BSI OPS</b>';
        if (states.incPink.has(tx.id)) tx.desc += '<br><b>SETORAN TUNAI</b>';
    });

    return {
        processed,
        summary: {
            rQris: rawQris,
            rEdc: rawEdc,
            tOps: totalOps,
            tSetoran: totalSetoran,
            qAct,
            qErr,
            eAct,
            eErr,
            aQris: actualQris,
            aEdc: actualEdc
        }
    };
}
