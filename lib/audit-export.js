// Penulis DOCX minimal untuk tabel hasil Audit Mutasi BSI.
//
// Memakai struktur ZIP yang sama dengan lib/xlsx.js, jadi tidak ada pustaka
// luar, CDN, atau unduhan saat tombol Word ditekan. Yang dihasilkan cukup
// untuk Word/Google Docs: tabel border, lebar kolom tetap, warna sel, dan
// baris keterangan tebal berwarna.

import { buildZip, escapeXml } from './xlsx.js';

const DEFAULT_WIDTHS = [1444, 1625, 2798, 451, 903, 361, 361, 1083];

function runProperties(line = {}) {
    const props = [];
    if (line.bold) props.push('<w:b/>');
    if (line.color) props.push(`<w:color w:val="${escapeXml(line.color)}"/>`);
    if (line.highlight) props.push(`<w:highlight w:val="${escapeXml(line.highlight)}"/>`);
    props.push('<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>');
    props.push('<w:sz w:val="13"/>');
    return `<w:rPr>${props.join('')}</w:rPr>`;
}

function cellXml(cell, width) {
    const value = typeof cell === 'string' ? { text: cell } : (cell ?? {});
    const fill = value.fill
        ? `<w:shd w:val="clear" w:color="auto" w:fill="${escapeXml(value.fill)}"/>`
        : '';
    const align = value.align === 'right' ? 'right' : value.align === 'center' ? 'center' : 'left';
    const lines = Array.isArray(value.lines) && value.lines.length
        ? value.lines
        : [{
            text: value.text ?? '',
            bold: value.bold,
            color: value.color,
            highlight: value.highlight
        }];

    const paragraphs = lines.map((line) => {
        const props = runProperties({
            bold: line.bold ?? value.bold,
            color: line.color ?? value.color ?? '000000',
            highlight: line.highlight ?? value.highlight
        });
        return `<w:p><w:pPr><w:jc w:val="${align}"/><w:spacing w:before="0" w:after="0"/></w:pPr>`
            + `<w:r>${props}<w:t xml:space="preserve">${escapeXml(line.text ?? '')}</w:t></w:r></w:p>`;
    }).join('');

    // Sama seperti TableCell dari library docx di Pandora: rata tengah,
    // margin 0 atas/bawah dan 30 kiri/kanan (DXA).
    const cellProperties = `<w:tcW w:w="${width}" w:type="dxa"/>${fill}`
        + '<w:vAlign w:val="center"/>'
        + '<w:tcMar><w:top w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/>'
        + '<w:left w:w="30" w:type="dxa"/><w:right w:w="30" w:type="dxa"/></w:tcMar>';
    return `<w:tc><w:tcPr>${cellProperties}</w:tcPr>${paragraphs}</w:tc>`;
}

function rowXml(row, widths, isHeader = false) {
    const cells = row.map((cell, index) => cellXml(cell, widths[index] ?? 1000)).join('');
    const properties = isHeader ? '<w:trPr><w:tblHeader/></w:trPr>' : '';
    return `<w:tr>${properties}${cells}</w:tr>`;
}

/**
 * @param {Array<Array<string|object>>} rows Baris pertama dianggap header.
 * @param {{widths?: number[], headerFill?: string}} options
 * @returns {Uint8Array} isi file .docx
 */
export function buildAuditDocx(rows, options = {}) {
    const widths = Array.isArray(options.widths) && options.widths.length
        ? options.widths
        : DEFAULT_WIDTHS;
    const headerFill = options.headerFill ?? '00A09D';
    const tableRows = rows.map((row, index) => {
        if (index !== 0) return rowXml(row, widths);
        const header = row.map((cell) => {
            const value = typeof cell === 'string' ? { text: cell } : (cell ?? {});
            return { ...value, bold: false, fill: headerFill, color: '000000' };
        });
        return rowXml(header, widths, true);
    }).join('');

    const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map(side => `<w:${side} w:val="single" w:sz="4" w:color="000000"/>`)
        .join('');

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="${widths.reduce((sum, width) => sum + width, 0)}" w:type="dxa"/>
        <w:tblLayout w:type="fixed"/>
        <w:tblBorders>${borders}</w:tblBorders>
      </w:tblPr>
      <w:tblGrid>${widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>
      ${tableRows}
    </w:tbl>
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

    const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="13"/></w:rPr></w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

    return buildZip([
        { name: '[Content_Types].xml', data: contentTypes },
        { name: '_rels/.rels', data: rootRels },
        { name: 'word/document.xml', data: documentXml },
        { name: 'word/_rels/document.xml.rels', data: documentRels },
        { name: 'word/styles.xml', data: stylesXml }
    ]);
}
