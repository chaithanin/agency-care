import { type CSSProperties } from 'react';
import {
  type AgencyPromotion, type DocumentBranding, FALLBACK_BRANDING,
  longDate, offerText, shortDate,
} from '../../utils/promotionDoc';

/**
 * จดหมายเสนอโปรโมชันขนาด A4 แนวตั้ง
 * ลำดับข้อมูลและสไตล์อิงเอกสารตัวอย่างของบริษัท (Joint Venture As Vip Promotion)
 * ใช้หน่วย mm ทั้งใบให้พิมพ์ออกมาตรงกับที่เห็น และคุมสีเองไม่ให้ธีมมืดของแอปมามีผล
 */
export const LETTER_ELEMENT_ID = 'promo-letter';

interface Props {
  promo: AgencyPromotion;
  branding?: DocumentBranding | null;
}

export default function PromotionLetter({ promo, branding }: Props) {
  const b = branding ?? FALLBACK_BRANDING;
  const navy = b.brandPrimaryColor || FALLBACK_BRANDING.brandPrimaryColor;
  const gold = b.brandSecondaryColor || FALLBACK_BRANDING.brandSecondaryColor;
  const serif = 'Georgia, "Times New Roman", "Sarabun", serif';

  const projectLogos = (b.projectLogos ?? []).filter(Boolean);
  const terms = (promo.terms ?? '')
    .split('\n')
    .map((l) => l.replace(/^[•\-•*]\s*/, '').trim())
    .filter(Boolean);

  const label: CSSProperties = {
    fontFamily: serif, fontWeight: 700, fontSize: '3.6mm', color: '#14213d', whiteSpace: 'nowrap',
  };
  const value: CSSProperties = { fontFamily: serif, fontSize: '3.8mm', color: '#14213d', fontWeight: 600 };

  return (
    <div
      id={LETTER_ELEMENT_ID}
      style={{
        width: '186mm',
        minHeight: '265mm',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        background: '#fff',
        backgroundImage: b.documentBorder ? `url(${b.documentBorder})` : undefined,
        backgroundSize: '100% 100%',
        backgroundRepeat: 'no-repeat',
        color: '#14213d',
        fontFamily: '"Sarabun", Arial, sans-serif',
        padding: '12mm 14mm 10mm',
        boxSizing: 'border-box',
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
      }}
    >
      {/* กรอบประดับ — ใช้เมื่อยังไม่ได้ตั้งค่ารูปกรอบของบริษัท */}
      {!b.documentBorder && <OrnateFrame navy={navy} gold={gold} />}

      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', flex: 1 }}>
        {/* ── ตราบริษัทและโลโก้โครงการ ── */}
        <div style={{ textAlign: 'center' }}>
          {b.companyLogo ? (
            <img src={b.companyLogo} alt={b.companyName} style={{ height: '18mm', objectFit: 'contain' }} />
          ) : (
            <div style={{ fontFamily: serif, color: '#111' }}>
              <div style={{ fontSize: '9mm', letterSpacing: '0.04em', lineHeight: 1 }}>
                {b.companyName.toUpperCase()}
              </div>
              {b.companyNameTh && (
                <div style={{ fontSize: '4.6mm', marginTop: '1mm' }}>{b.companyNameTh}</div>
              )}
            </div>
          )}
          {projectLogos.length > 0 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6mm', marginTop: '3mm' }}>
              {projectLogos.map((src, i) => (
                <img key={i} src={src} alt="" style={{ height: '7mm', objectFit: 'contain' }} />
              ))}
            </div>
          )}
        </div>

        {/* ── ชื่อโปรโมชัน ── */}
        <h1 style={{
          fontFamily: serif, fontWeight: 400, fontSize: '11mm', lineHeight: 1.15,
          textAlign: 'center', margin: '6mm 0 0', color: navy,
        }}>
          {promo.title}
        </h1>

        {/* ── แถบชื่อเอเจนซี่ (ทอง) คั่นด้วยเส้นบาง ── */}
        <div style={{ margin: '4mm 0 0' }}>
          <GoldRule gold={gold} />
          <div style={{
            fontFamily: serif, fontWeight: 700, fontSize: '7mm', color: gold,
            letterSpacing: '0.02em', padding: '2.5mm 0 2mm', paddingLeft: '4mm',
          }}>
            AGENCY&nbsp;:&nbsp;&nbsp;{promo.agency?.name ?? '—'}
          </div>
          <GoldRule gold={gold} flip />
        </div>

        {/* ── หัวข้อรอง ── */}
        {promo.subtitle && (
          <div style={{
            textAlign: 'center', fontFamily: serif, fontWeight: 700, fontSize: '5mm',
            color: '#111', margin: '7mm 0 0', letterSpacing: '0.02em',
          }}>
            {promo.subtitle.toUpperCase()}
          </div>
        )}

        {/* ── เนื้อหาแบบป้ายกำกับ : ค่า ── */}
        <div style={{ marginTop: '9mm', display: 'flex', flexDirection: 'column', gap: '5mm' }}>
          <Field label="EXCLUSIVE OFFER" labelStyle={label}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.4mm' }}>
              {promo.offers.map((o, i) => (
                <div key={o.id ?? i} style={value}>
                  {i === 0 ? ': ' : '  '}{offerText(o)}
                  {o.description && o.offerUnit !== 'text' && (
                    <span style={{ fontWeight: 400, fontSize: '3.4mm' }}> — {o.description}</span>
                  )}
                </div>
              ))}
            </div>
          </Field>

          <Field label="Projects" labelStyle={{ ...label, textTransform: 'none' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2mm' }}>
              {promo.projects.map((p, i) => (
                <div key={p.id ?? i} style={value}>
                  {i === 0 ? ': ' : '  '}{p.projectName}
                </div>
              ))}
            </div>
          </Field>

          <Field label="Validity Until" labelStyle={label}>
            <div style={value}>: {shortDate(promo.startDate)} – {shortDate(promo.endDate)}</div>
          </Field>
        </div>

        {/* ── เงื่อนไข ── */}
        {terms.length > 0 && (
          <div style={{ marginTop: '10mm' }}>
            <div style={{ fontFamily: serif, fontWeight: 700, fontStyle: 'italic', fontSize: '3.8mm', marginBottom: '2.5mm' }}>
              Terms and Condition:
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8mm' }}>
              {terms.map((t, i) => (
                <div key={i} style={{
                  fontFamily: serif, fontSize: '3.1mm', lineHeight: 1.45, color: '#1a1a1a',
                  textAlign: 'justify', paddingLeft: '3mm', textIndent: '-3mm',
                }}>
                  *{t}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── ช่องลงนามแบบสลับระดับตามเอกสารจริง ── */}
        <div style={{ marginTop: 'auto', paddingTop: '10mm', breakInside: 'avoid' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '10mm' }}>
            <SignatureLine
              label="Agency Representative"
              image={promo.agencySignatureUrl}
              caption={promo.agencySignerName ?? promo.contactPerson}
              gold={gold}
            />
            <SignatureLine
              label="Validity Date"
              above={`${longDate(promo.startDate)} – ${longDate(promo.endDate)}`}
              gold={gold}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: '6mm' }}>
            <div style={{ width: '62mm' }}>
              <SignatureLine
                label="Offered By"
                image={promo.companySignatureUrl}
                caption={promo.offeredByName ?? promo.createdBy?.name}
                gold={gold}
              />
            </div>
          </div>
        </div>

        {/* ── ท้ายเอกสาร: เลขที่เอกสารไว้อ้างอิงย้อนหลัง ── */}
        <div style={{
          display: 'flex', justifyContent: 'space-between',
          marginTop: '6mm', fontSize: '2.7mm', color: '#8a8a8a', fontFamily: '"Sarabun", Arial, sans-serif',
        }}>
          <span>{promo.promotionNumber}</span>
          <span>{b.website}</span>
        </div>
      </div>
    </div>
  );
}

function Field({
  label, labelStyle, children,
}: { label: string; labelStyle: CSSProperties; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: '4mm', alignItems: 'flex-start' }}>
      <div style={{ ...labelStyle, width: '42mm', flex: 'none', paddingTop: '0.3mm' }}>{label}</div>
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}

function GoldRule({ gold, flip }: { gold: string; flip?: boolean }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '2mm',
      transform: flip ? 'scaleY(-1)' : undefined,
    }}>
      <Dot gold={gold} />
      <div style={{ height: '0.25mm', background: gold, flex: 1 }} />
      <svg width="34" height="10" viewBox="0 0 34 10" fill="none" stroke={gold} strokeWidth="0.8">
        <path d="M2 6c4 0 5-4 8-4s4 4 7 4 4-4 7-4 4 4 8 4" />
      </svg>
      <div style={{ height: '0.25mm', background: gold, flex: 1 }} />
      <Dot gold={gold} />
    </div>
  );
}

const Dot = ({ gold }: { gold: string }) => (
  <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke={gold} strokeWidth="0.9">
    <circle cx="4" cy="4" r="2.6" />
  </svg>
);

/** เส้นลงนามพร้อมป้ายกำกับ — รองรับลายเซ็นดิจิทัลถ้ามี ถ้าไม่มีก็เป็นเส้นเปล่า */
function SignatureLine({
  label, caption, above, image, gold,
}: { label: string; caption?: string | null; above?: string; image?: string | null; gold: string }) {
  return (
    <div style={{ flex: 1, minWidth: '54mm' }}>
      <div style={{ height: '12mm', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
        {image
          ? <img src={image} alt="" style={{ maxHeight: '12mm', maxWidth: '100%', objectFit: 'contain' }} />
          : above
            ? <span style={{ fontFamily: 'Georgia, serif', fontSize: '3.4mm', paddingBottom: '1mm' }}>{above}</span>
            : null}
      </div>
      <div style={{ height: '0.35mm', background: gold }} />
      <div style={{
        textAlign: 'center', marginTop: '1.6mm', fontSize: '3.4mm', fontWeight: 700,
        letterSpacing: '0.04em', color: '#111', textTransform: 'uppercase',
      }}>
        {label}
      </div>
      {caption && (
        <div style={{ textAlign: 'center', fontSize: '2.9mm', color: '#666' }}>{caption}</div>
      )}
    </div>
  );
}

/** กรอบประดับสองชั้นพร้อมลายมุม — ใช้แทนจนกว่าจะอัปโหลดกรอบจริงของบริษัท */
function OrnateFrame({ navy, gold }: { navy: string; gold: string }) {
  const corner = (rotate: string, pos: CSSProperties) => (
    <svg
      width="64" height="64" viewBox="0 0 64 64" fill="none" stroke={navy} strokeWidth="1.6"
      style={{ position: 'absolute', transform: rotate, ...pos }}
    >
      <path d="M4 34C4 16 16 4 34 4" />
      <path d="M10 40C10 22 22 10 40 10" stroke={gold} strokeWidth="1" />
      <circle cx="8" cy="8" r="3.2" />
      <circle cx="17" cy="6" r="2" />
      <circle cx="6" cy="17" r="2" />
    </svg>
  );
  return (
    <div style={{ position: 'absolute', inset: '4mm', pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', inset: 0, border: `0.9mm solid ${navy}` }} />
      <div style={{ position: 'absolute', inset: '2mm', border: `0.2mm solid ${gold}` }} />
      {corner('rotate(0deg)', { left: 0, top: 0 })}
      {corner('rotate(90deg)', { right: 0, top: 0 })}
      {corner('rotate(180deg)', { right: 0, bottom: 0 })}
      {corner('rotate(270deg)', { left: 0, bottom: 0 })}
    </div>
  );
}

/** CSS สำหรับพิมพ์ — ซ่อน chrome ของแอปทั้งหมด เหลือเฉพาะจดหมาย */
export const PRINT_STYLE = `
@media print {
  @page { size: A4 portrait; margin: 10mm; }
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #${LETTER_ELEMENT_ID}, #${LETTER_ELEMENT_ID} * { visibility: visible !important; }
  #${LETTER_ELEMENT_ID} {
    position: absolute !important; left: 0 !important; top: 0 !important;
    margin: 0 !important; box-shadow: none !important;
  }
  .no-print { display: none !important; }
}
`;
