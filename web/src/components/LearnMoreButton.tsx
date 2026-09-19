import { styled } from '@mui/material/styles';

/**
 * Uiverse "learn-more" animated button (by cssbuttons-io) adapted to MUI + theme.
 * วงกลมเข้ม + ลูกศร ขยายเต็มความกว้างตอน hover, ตัวอักษรเปลี่ยนเป็นขาว
 */
const Btn = styled('button')(({ theme }) => {
  const dark = theme.palette.mode === 'dark';
  const circle = dark ? theme.palette.primary.main : '#282936';
  const text = dark ? '#E2E8F0' : '#282936';
  return {
    position: 'relative',
    display: 'inline-block',
    cursor: 'pointer',
    outline: 'none',
    border: 0,
    verticalAlign: 'middle',
    textDecoration: 'none',
    background: 'transparent',
    padding: 0,
    fontFamily: 'inherit',
    width: '100%',
    minHeight: '2.6rem',
    '& .circle': {
      transition: 'all 0.45s cubic-bezier(0.65,0,0.076,1)',
      position: 'relative',
      display: 'block',
      margin: 0,
      width: '2.6rem',
      height: '2.6rem',
      background: circle,
      borderRadius: '1.625rem',
    },
    '& .circle .icon': {
      transition: 'all 0.45s cubic-bezier(0.65,0,0.076,1)',
      position: 'absolute',
      top: 0,
      bottom: 0,
      margin: 'auto',
      background: '#fff',
    },
    '& .circle .icon.arrow': {
      left: '0.7rem',
      width: '1.125rem',
      height: '0.125rem',
      background: 'none',
    },
    '& .circle .icon.arrow::before': {
      position: 'absolute',
      content: '""',
      top: '-0.29rem',
      right: '0.0625rem',
      width: '0.625rem',
      height: '0.625rem',
      borderTop: '0.125rem solid #fff',
      borderRight: '0.125rem solid #fff',
      transform: 'rotate(45deg)',
    },
    '& .button-text': {
      transition: 'all 0.45s cubic-bezier(0.65,0,0.076,1)',
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      padding: '0.62rem 0',
      margin: '0 0 0 1.85rem',
      color: text,
      fontWeight: 700,
      lineHeight: 1.6,
      textAlign: 'center',
      textTransform: 'uppercase',
      fontSize: '0.78rem',
      letterSpacing: '0.02em',
    },
    '&:hover .circle': { width: '100%' },
    '&:hover .circle .icon.arrow': { background: '#fff', transform: 'translate(1rem, 0)' },
    '&:hover .button-text': { color: '#fff' },
  };
});

export default function LearnMoreButton({ text, onClick, title }: { text: string; onClick?: () => void; title?: string }) {
  return (
    <Btn type="button" onClick={onClick} title={title} aria-label={title ?? text}>
      <span className="circle" aria-hidden="true"><span className="icon arrow" /></span>
      <span className="button-text">{text}</span>
    </Btn>
  );
}
