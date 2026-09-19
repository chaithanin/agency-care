import { Button } from '@mui/material';
import { Download } from '@mui/icons-material';
import { exportTableToPdf } from '../utils/exportPdf';
import { useExport } from '../context/ExportContext';
import { openDataReport } from '../utils/pageExport';

interface ExportPdfButtonProps {
  tableId: string;
  filename: string;
  title?: string;
  variant?: 'contained' | 'outlined' | 'text';
  size?: 'small' | 'medium' | 'large';
}

/**
 * Export PDF.
 *
 * If the page registered its data with `useRegisterExport`, that is what gets exported — the
 * WHOLE list, not the rows currently on screen. Without it the button falls back to printing the
 * table in the DOM, which is only the current page once a table is paginated.
 */
export function ExportPdfButton({
  tableId,
  filename,
  title,
  variant = 'outlined',
  size = 'small',
}: ExportPdfButtonProps) {
  const { current } = useExport();

  const handleExport = () => {
    if (current?.rows.length) {
      const res = openDataReport(title ?? current.title, current.columns, current.rows);
      if (res.ok) return;
    }
    exportTableToPdf(tableId, filename, title);
  };

  return (
    <Button
      size={size}
      variant={variant}
      startIcon={<Download />}
      onClick={handleExport}
    >
      Export PDF
    </Button>
  );
}
