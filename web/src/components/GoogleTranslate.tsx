import { useEffect, useState } from 'react';
import { Button, Menu, MenuItem, ListItemText, Box, Typography } from '@mui/material';
import ArrowDropDownRoundedIcon from '@mui/icons-material/ArrowDropDownRounded';

/**
 * ตัวเลือกภาษา (แปลทั้งหน้าด้วย Google Website Translator) — dropdown ทำเองให้เข้ากับธีมเว็บ
 * + มีธงชาติ; สั่งแปลด้วยการตั้ง cookie googtrans แล้ว reload (Google engine อ่าน cookie ตอนโหลด)
 */
const INCLUDED = 'en,th,zh-CN,zh-TW,ru,ja,ko,hi,ar,iw,fr,de,es,pt,vi,id,ms,tl,my,km';

interface Lang { code: string; flag: string; name: string; th: string }
const LANGS: Lang[] = [
  { code: 'th', flag: '🇹🇭', name: 'ไทย', th: 'Thai' },
  { code: 'en', flag: '🇬🇧', name: 'English', th: 'English' },
  { code: 'zh-CN', flag: '🇨🇳', name: '简体中文', th: 'Chinese (Simplified)' },
  { code: 'zh-TW', flag: '🇹🇼', name: '繁體中文', th: 'Chinese (Traditional)' },
  { code: 'ja', flag: '🇯🇵', name: '日本語', th: 'Japanese' },
  { code: 'ko', flag: '🇰🇷', name: '한국어', th: 'Korean' },
  { code: 'ru', flag: '🇷🇺', name: 'Русский', th: 'Russian' },
  { code: 'de', flag: '🇩🇪', name: 'Deutsch', th: 'German' },
  { code: 'fr', flag: '🇫🇷', name: 'Français', th: 'French' },
  { code: 'es', flag: '🇪🇸', name: 'Español', th: 'Spanish' },
  { code: 'pt', flag: '🇧🇷', name: 'Português', th: 'Portuguese (Brazil)' },
  { code: 'vi', flag: '🇻🇳', name: 'Tiếng Việt', th: 'Vietnamese' },
  { code: 'id', flag: '🇮🇩', name: 'Indonesia', th: 'Indonesian' },
  { code: 'ms', flag: '🇲🇾', name: 'Melayu', th: 'Malay' },
  { code: 'tl', flag: '🇵🇭', name: 'Filipino', th: 'Filipino' },
  { code: 'my', flag: '🇲🇲', name: 'မြန်မာ', th: 'Myanmar (Burmese)' },
  { code: 'km', flag: '🇰🇭', name: 'ខ្មែរ', th: 'Khmer' },
  { code: 'hi', flag: '🇮🇳', name: 'हिन्दी', th: 'Hindi' },
  { code: 'ar', flag: '🇸🇦', name: 'العربية', th: 'Arabic' },
  { code: 'iw', flag: '🇮🇱', name: 'עברית', th: 'Hebrew' },
];

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${value};path=/`;
  const host = window.location.hostname;
  const parts = host.split('.');
  if (parts.length > 2) {
    const parent = '.' + parts.slice(-2).join('.');
    document.cookie = `${name}=${value};path=/;domain=${parent}`;
  }
}

// ลบ cookie googtrans ทุก scope (host + parent domain) → Google หยุดแปล, กลับเป็นอังกฤษ native
function clearGoogTrans() {
  const expire = 'Thu, 01 Jan 1970 00:00:00 GMT';
  document.cookie = `googtrans=;path=/;expires=${expire}`;
  const host = window.location.hostname;
  const parts = host.split('.');
  if (parts.length > 2) {
    const parent = '.' + parts.slice(-2).join('.');
    document.cookie = `googtrans=;path=/;domain=${parent};expires=${expire}`;
  }
}

function currentCode(): string {
  const m = document.cookie.match(/googtrans=\/[^/]*\/([^;]+)/);
  return m ? decodeURIComponent(m[1]) : 'en';
}

export default function GoogleTranslate() {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const [code, setCode] = useState<string>(() => currentCode());

  useEffect(() => {
    // base app เป็นอังกฤษ native — ค่าเริ่มต้น = ไม่แปล (ไม่ตั้ง googtrans)
    // ถ้าเคยตั้งเป็น en ไว้ (จากเวอร์ชันเดิม /auto/en) ให้ล้างทิ้งเพื่อไม่ให้ Google แปลหน้าอังกฤษซ้ำ
    const m = document.cookie.match(/googtrans=\/[^/]*\/([^;]+)/);
    if (m && decodeURIComponent(m[1]) === 'en') {
      clearGoogTrans();
      setCode('en');
    }

    (window as any).googleTranslateElementInit = () => {
      const g = (window as any).google;
      if (!g?.translate?.TranslateElement) return;
      const el = document.getElementById('google_translate_element');
      if (el && el.childNodes.length) return;
      new g.translate.TranslateElement(
        { pageLanguage: 'auto', includedLanguages: INCLUDED, layout: g.translate.TranslateElement.InlineLayout.SIMPLE, autoDisplay: false },
        'google_translate_element',
      );
    };

    if (!document.getElementById('google-translate-script')) {
      const s = document.createElement('script');
      s.id = 'google-translate-script';
      s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
      s.async = true;
      document.body.appendChild(s);
    } else if ((window as any).google?.translate) {
      (window as any).googleTranslateElementInit();
    }

    // ซ่อน UI เนทีฟของ Google ทั้งหมด (ใช้ dropdown ของเราแทน) + กันแบนเนอร์ดันเลย์เอาต์
    if (!document.getElementById('gt-style-fix')) {
      const st = document.createElement('style');
      st.id = 'gt-style-fix';
      st.textContent = `
        #google_translate_element { display: none !important; }
        .goog-te-banner-frame, .skiptranslate iframe { display: none !important; }
        body { top: 0 !important; position: static !important; }
        /* ซ่อน tooltip/บอลลูน "ข้อความต้นฉบับ + ให้คะแนน" ที่โผล่ตอน hover ข้อความแปล */
        #goog-gt-tt, .goog-te-balloon-frame, .goog-tooltip, .goog-tooltip:hover,
        .jfk-bubble, .jfk-bubble.gtx-bubble, .goog-te-spinner-pos { display: none !important; }
        .goog-text-highlight { background: none !important; box-shadow: none !important; border: none !important; }
        font[style], .goog-text-highlight { background-color: transparent !important; }
      `;
      document.head.appendChild(st);
    }
  }, []);

  const choose = (c: string) => {
    setAnchor(null);
    if (c === code) return;
    if (c === 'en') {
      // อังกฤษ = ปิด Google Translate ทั้งหมด (หน้าเป็นอังกฤษ native อยู่แล้ว ไม่ต้องแปล)
      clearGoogTrans();
    } else {
      // ภาษาอื่น = แปลจากอังกฤษ (base) → target
      setCookie('googtrans', `/en/${c}`);
    }
    window.location.reload();
  };

  const cur = LANGS.find((l) => l.code === code) ?? LANGS[1];

  return (
    <>
      <Button
        size="small"
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-label={`Language: ${cur.name}. Change language`}
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        endIcon={<ArrowDropDownRoundedIcon />}
        translate="no"
        className="notranslate"
        sx={{
          color: 'text.secondary',
          border: '1px solid', borderColor: 'divider', borderRadius: 2.5,
          px: 1, py: 0.4, gap: 0.5, textTransform: 'none', minWidth: 0,
          '& .MuiButton-endIcon': { ml: 0 },
        }}
      >
        <Box component="span" sx={{ fontSize: 16, lineHeight: 1 }}>{cur.flag}</Box>
        <Typography variant="caption" fontWeight={700} noWrap sx={{ maxWidth: 90 }}>{cur.name}</Typography>
      </Button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        translate="no"
        className="notranslate"
        slotProps={{ paper: { className: 'notranslate', sx: { maxHeight: 380, mt: 0.5, minWidth: 200, borderRadius: 2 } } }}
      >
        {LANGS.map((l) => (
          <MenuItem key={l.code} selected={l.code === code} onClick={() => choose(l.code)} sx={{ gap: 1.2, py: 0.8 }}>
            <Box component="span" sx={{ fontSize: 18, lineHeight: 1 }}>{l.flag}</Box>
            <ListItemText
              primary={l.name}
              secondary={l.th}
              primaryTypographyProps={{ fontSize: 14, fontWeight: l.code === code ? 700 : 500 }}
              secondaryTypographyProps={{ fontSize: 11 }}
            />
          </MenuItem>
        ))}
      </Menu>
      <div id="google_translate_element" translate="no" className="notranslate" style={{ display: 'none' }} />
    </>
  );
}
