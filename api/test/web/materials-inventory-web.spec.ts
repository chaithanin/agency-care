import * as fs from 'fs';
import * as path from 'path';
import { qrLabelsHtml } from '../../../web/src/utils/qrLabels';
import { ATTACHABLE } from '../../src/attachments/attachments.rules';

/**
 * Materials inventory on the web (#34): the QR label sheet, the deep links a scanned label opens,
 * the new tabs, the photo kinds, and the materials section in Seller Report Performance.
 */
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const read = (p: string) => fs.readFileSync(p, 'utf8');
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('QR label sheet', () => {
  it('one label per entry, with the picture, the code and the name', () => {
    const html = qrLabelsHtml([{ title: 'STAND-001', sub: 'Standee - Head office', dataUrl: PNG }, { title: 'LF1', dataUrl: PNG }], 'Asset QR labels');
    expect(html.match(/class="label"/g)).toHaveLength(2);
    expect(html).toContain(`<img src="${PNG}"`);
    expect(html).toContain('STAND-001');
    expect(html).toContain('2 labels');
  });

  it('names typed by people are escaped, and only a picture the server drew is shown', () => {
    const html = qrLabelsHtml([
      { title: '<script>alert(1)</script>', sub: 'a "quoted" & <b>', dataUrl: 'javascript:alert(1)' },
      { title: 'X', dataUrl: 'https://evil.example/x.png' },
    ]);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('a &quot;quoted&quot; &amp; &lt;b&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('evil.example');
    expect(html.match(/No QR/g)).toHaveLength(2);
  });
});

describe('the Inventory page', () => {
  const page = read(web('pages', 'InventoryPage.tsx'));
  it('a scanned label opens the item (?item=) or the asset (?asset=)', () => {
    expect(page).toContain("params.get('item')");
    expect(page).toContain("params.get('asset')");
    expect(page).toContain('<CatalogueTab openItem={openItem}');
    expect(page).toContain('<AssetsTab openAsset={openAsset}');
  });
  it('keeps its four tabs and adds Catalogue, Assets, and - for those who see costs - Suppliers and Reports', () => {
    for (const t of ['Stock', 'Movements', 'Locations', 'Distribution', 'Catalogue', 'Assets']) expect(page).toContain(`label: '${t}'`);
    expect(page).toMatch(/can\?\.seeCosts \? \[\{ key: 'suppliers', label: 'Suppliers' \}, \{ key: 'reports', label: 'Reports' \}\]/);
  });
  it('the QR target and the page agree on the parameter names', () => {
    const rules = read(path.join(__dirname, '..', '..', 'src', 'inventory', 'materials-inventory.rules.ts'));
    expect(rules).toContain('`${base}/inventory?${kind}=${encodeURIComponent(key)}`');
  });
});

describe('photos', () => {
  it('the web knows the same three photo kinds the server accepts', () => {
    const union = read(web('components', 'Attachments.tsx'));
    for (const k of ['posm_item', 'inventory_asset', 'inventory_damage']) {
      expect(ATTACHABLE as readonly string[]).toContain(k);
      expect(union).toContain(`| '${k}'`);
    }
  });
  it('item, asset and damage dialogs use them', () => {
    expect(read(web('components', 'inventory', 'ItemDetailDialog.tsx'))).toContain('entity="posm_item"');
    expect(read(web('components', 'inventory', 'ItemDetailDialog.tsx'))).toContain('entity="inventory_damage"');
    expect(read(web('components', 'inventory', 'AssetsTab.tsx'))).toContain('entity="inventory_asset"');
  });
});

describe('Seller Report Performance', () => {
  it('shows the materials section with the report\'s own filter', () => {
    const page = read(web('pages', 'SellerReportPage.tsx'));
    expect(page).toContain("import SellerMaterials from '../components/inventory/SellerMaterials';");
    expect(page).toContain('<SellerMaterials filter={filter} />');
    expect(read(web('api', 'materialsInventory.ts'))).toContain("'/inventory/seller-materials'");
  });
});
