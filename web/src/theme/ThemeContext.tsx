import { createContext, useContext, useState, useEffect } from 'react';
import { ThemeProvider, createTheme, responsiveFontSizes, CssBaseline, Box } from '@mui/material';

type ThemeMode = 'light' | 'dark';

// ── Custom checkbox (Uiverse style: กล่องดำมน + เรืองแสงรุ้งตอนติ๊ก) ใช้ทั้งเว็บผ่าน MuiCheckbox ──
const CB = 20; // px
const cbBox = {
  boxSizing: 'border-box' as const,
  width: CB, height: CB, background: '#000', borderRadius: '6px',
  display: 'inline-block', position: 'relative' as const,
  border: '1px solid rgba(120,120,120,0.45)',
  transition: 'box-shadow 0.5s ease, background 0.3s ease',
};
function CheckboxIcon() {
  return <Box sx={cbBox} />;
}
function CheckboxCheckedIcon() {
  return (
    <Box sx={{
      ...cbBox,
      borderColor: 'transparent',
      boxShadow: [
        '-8px -8px 15px 0px #5B51D8', '0 -8px 15px 0px #833AB4', '8px -8px 15px 0px #E1306C',
        '8px 0 15px 0px #FD1D1D', '8px 8px 15px 0px #F77737', '0 8px 15px 0px #FCAF45',
        '-8px 8px 15px 0px #FFDC80',
      ].join(', '),
      '&::after': {
        content: '""', position: 'absolute', left: '35%', top: '16%',
        width: '25%', height: '50%', border: 'solid #f0f0f0',
        borderWidth: '0 2px 2px 0', transform: 'rotate(45deg)',
      },
    }} />
  );
}

interface ThemeContextType {
  mode: ThemeMode;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}

interface ThemeProviderProps {
  children: React.ReactNode;
}

export function AppThemeProvider({ children }: ThemeProviderProps) {
  const [mode, setMode] = useState<ThemeMode>(() => {
    // Load from localStorage
    const saved = localStorage.getItem('theme-mode');
    return (saved as ThemeMode) || 'light';
  });

  useEffect(() => {
    // Save to localStorage
    localStorage.setItem('theme-mode', mode);
    // Set the body background based on the mode (dark mode overrides the light gradient from design-tokens.css)
    // Empty value = restore the original CSS (pastel gradient for light mode)
    document.body.style.background =
      mode === 'dark' ? 'linear-gradient(135deg, #0F172A 0%, #111827 60%, #1F2937 100%)' : '';
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const theme = responsiveFontSizes(createTheme({
    shape: { borderRadius: 16 },
    palette: {
      mode,
      ...(mode === 'light'
        ? {
            // Premium glassmorphism — soft blue + white
            primary: { main: '#1E88E5', light: '#42A5F5', dark: '#1565C0' },
            secondary: { main: '#42A5F5', light: '#7BC0FA', dark: '#1E88E5' },
            success: { main: '#67C587', light: '#8FD6A6', dark: '#3FA968' },
            error: { main: '#E5484D', light: '#F0797C', dark: '#C13438' },
            warning: { main: '#FFB74D', light: '#FFD08A', dark: '#E29433' },
            info: { main: '#42A5F5', light: '#7BC0FA', dark: '#1E88E5' },
            // Frosted surfaces
            background: { default: '#F5F8FC', paper: '#FFFFFF' },
            text: { primary: '#222222', secondary: '#7B8794', disabled: '#AEB7C2' },
            divider: '#E8EDF3',
            action: {
              active: '#1E88E5',
              hover: '#F0F5FB',
              selected: '#E7F1FB',
              disabled: '#AEB7C2',
              disabledBackground: '#F0F3F7',
            },
          }
        : {
            primary: { main: '#3B82F6', light: '#60A5FA', dark: '#1E40AF' },
            secondary: { main: '#A78BFA', light: '#D8B4FE', dark: '#7C3AED' },
            success: { main: '#22C55E', light: '#86EFAC', dark: '#16A34A' },
            error: { main: '#EF4444', light: '#F87171', dark: '#DC2626' },
            warning: { main: '#FBBF24', light: '#FCD34D', dark: '#D97706' },
            info: { main: '#38BDF8', light: '#7DD3FC', dark: '#0284C7' },
            background: { default: '#1F2937', paper: '#111827' },
            text: { primary: '#F1F5F9', secondary: '#CBD5E1', disabled: '#6B7280' },
            divider: '#374151',
            action: {
              active: '#F1F5F9',
              hover: '#374151',
              selected: '#1F2937',
              disabled: '#6B7280',
              disabledBackground: '#374151',
            },
          }),
    },
    typography: {
      fontFamily: '"SF Pro Display", -apple-system, "Segoe UI", "Roboto", "Helvetica", "Arial", sans-serif',
      h1: { letterSpacing: '-0.02em', fontWeight: 700 },
      h2: { letterSpacing: '-0.015em', fontWeight: 700 },
      h3: { letterSpacing: '-0.01em', fontWeight: 700 },
      h4: { fontWeight: 700 },
      h5: { fontWeight: 700 },
      h6: { fontWeight: 600 },
      body1: { fontWeight: 400 },
      button: { fontWeight: 600, letterSpacing: '0em' },
    },
    components: {
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 999, textTransform: 'none', paddingLeft: 18, paddingRight: 18 },
          contained: {
            ...(mode === 'light'
              ? { boxShadow: '0 10px 24px -12px rgba(30,136,229,0.45)' }
              : {}),
          },
          outlined: {
            ...(mode === 'light'
              ? {
                  borderColor: '#E8EDF3',
                  color: '#1E88E5',
                  '&:hover': { backgroundColor: '#F0F5FB', borderColor: 'rgba(30,136,229,0.4)' },
                }
              : {}),
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            ...(mode === 'light'
              ? {
                  backgroundColor: '#FFFFFF',
                  color: '#222222',
                  borderRight: '1px solid #E8EDF3',
                }
              : {
                  backgroundColor: '#111827',
                  color: '#F1F5F9',
                  borderRight: '1px solid #374151',
                }),
          },
        },
      },
      MuiAppBar: {
        styleOverrides: {
          root: {
            ...(mode === 'light'
              ? {
                  backgroundColor: 'rgba(255,255,255,0.8)',
                  backdropFilter: 'blur(20px)',
                  color: '#222222',
                  borderBottom: '1px solid #E8EDF3',
                  boxShadow: '0 8px 30px -18px rgba(30,136,229,0.25)',
                }
              : {
                  backgroundColor: '#1F2937',
                  color: '#F1F5F9',
                  borderBottom: '1px solid #374151',
                }),
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 14,
            ...(mode === 'light'
              ? {
                  '&:hover': { backgroundColor: '#F0F5FB' },
                  '&.Mui-selected': {
                    backgroundColor: '#E7F1FB',
                    color: '#1565C0',
                    fontWeight: 700,
                    '& .MuiListItemIcon-root': { color: '#1E88E5' },
                    '&:hover': { backgroundColor: '#DCEBFA' },
                  },
                }
              : {}),
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            ...(mode === 'light' ? { backgroundImage: 'none', borderColor: '#E8EDF3' } : {}),
          },
          elevation1: {
            ...(mode === 'light'
              ? { boxShadow: '0 18px 50px -28px rgba(30,136,229,0.20)' }
              : {}),
          },
          rounded: { borderRadius: 20 },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            ...(mode === 'light'
              ? {
                  borderRadius: 20,
                  border: '1px solid #E8EDF3',
                  boxShadow: '0 20px 55px -30px rgba(30,136,229,0.22)',
                }
              : {}),
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            ...(mode === 'light'
              ? {
                  borderRadius: 24,
                  border: '1px solid rgba(255,255,255,0.6)',
                  boxShadow: '0 40px 100px -30px rgba(30,136,229,0.35)',
                }
              : {}),
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            ...(mode === 'light' ? { backgroundColor: '#FBFDFF' } : {}),
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: { borderRadius: 999, fontWeight: 600 },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: { ...(mode === 'light' ? { borderColor: '#EEF3F8' } : {}) },
          head: { ...(mode === 'light' ? { color: '#7B8794', fontWeight: 700 } : {}) },
        },
      },
      MuiDivider: {
        styleOverrides: {
          root: { ...(mode === 'light' ? { borderColor: '#E8EDF3' } : {}) },
        },
      },
      // Custom checkbox ทั้งเว็บ (Uiverse) — กล่องดำมน + เรืองแสงรุ้งตอนติ๊ก
      MuiCheckbox: {
        defaultProps: {
          disableRipple: true,
          icon: <CheckboxIcon />,
          checkedIcon: <CheckboxCheckedIcon />,
        },
        styleOverrides: {
          root: { padding: 6, '&:hover': { backgroundColor: 'transparent' } },
        },
      },
    },
  }));

  const toggleTheme = () => {
    setMode((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  return (
    <ThemeContext.Provider value={{ mode, toggleTheme }}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ThemeContext.Provider>
  );
}
