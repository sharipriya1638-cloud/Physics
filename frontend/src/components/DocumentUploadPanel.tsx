import { useEffect, useRef, useState } from 'react';
import { Eye, FilePlus2, FileText, X } from 'lucide-react';
import { CHALLENGE_CATEGORY_LABELS } from '../shared/physicsRules';
import type {
  AcademicYear,
  ChallengeCategory,
  Difficulty,
  PhysicsUnit,
} from '../shared/types';

type SpreadsheetPreview = {
  name: string;
  rows: string[][];
};

type DocumentPreview =
  | { kind: 'pdf'; url: string }
  | { kind: 'text'; content: string }
  | { kind: 'spreadsheet'; sheets: SpreadsheetPreview[]; truncated: boolean }
  | null;

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 100;
const MAX_PREVIEW_COLUMNS = 20;
const MAX_PREVIEW_SHEETS = 10;
const ACCEPTED_EXTENSIONS = ['docx', 'pdf', 'xlsx', 'xls', 'csv', 'txt'];

interface DocumentUploadPanelProps {
  years: AcademicYear[];
  units: PhysicsUnit[];
}

function formatFileSize(size: number): string {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentUploadPanel({ years, units }: DocumentUploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [yearId, setYearId] = useState<number>(years[0]?.id ?? 1);
  const yearUnits = units.filter((unit) => unit.academicYearId === yearId);
  const [unitId, setUnitId] = useState<number | ''>(yearUnits[0]?.id ?? '');
  const [category, setCategory] = useState<ChallengeCategory>('physics_quiz');
  const [difficulty, setDifficulty] = useState<Exclude<Difficulty, 'mixed'>>('medium');
  const [file, setFile] = useState<File | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<DocumentPreview>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!years.some((year) => year.id === yearId)) {
      setYearId(years[0]?.id ?? 1);
    }
  }, [yearId, years]);

  useEffect(() => {
    if (!yearUnits.some((unit) => unit.id === unitId)) {
      setUnitId(yearUnits[0]?.id ?? '');
    }
  }, [unitId, units, yearId]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChange = (selectedFile: File | null) => {
    setError('');
    setPreview(null);
    setPreviewUrl(null);
    setPreviewOpen(false);

    if (!selectedFile) {
      setFile(null);
      return;
    }

    const extension = selectedFile.name.split('.').pop()?.toLowerCase();
    if (!ACCEPTED_EXTENSIONS.includes(extension ?? '')) {
      setFile(null);
      setError('Choose a Word, PDF, Excel, CSV, or text file.');
      return;
    }
    if (selectedFile.size === 0 || selectedFile.size > MAX_FILE_SIZE) {
      setFile(null);
      setError('The selected file must be between 1 byte and 5 MB.');
      return;
    }
    setFile(selectedFile);
  };

  const openDocumentPreview = async () => {
    if (!file) return;
    setPreviewOpen(true);
    setPreview(null);
    setPreviewError('');
    setPreviewLoading(true);
    setPreviewUrl(null);

    try {
      const extension = file.name.split('.').pop()?.toLowerCase();
      if (extension === 'pdf') {
        const url = URL.createObjectURL(file);
        setPreviewUrl(url);
        setPreview({ kind: 'pdf', url });
        return;
      }

      if (extension === 'docx') {
        const { default: mammoth } = await import('mammoth');
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        setPreview({
          kind: 'text',
          content: result.value || 'No readable text was found in this document.',
        });
        return;
      }

      if (extension === 'xlsx' || extension === 'xls' || extension === 'csv') {
        const XLSX = await import('@e965/xlsx');
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        let truncated = workbook.SheetNames.length > MAX_PREVIEW_SHEETS;
        const sheets = workbook.SheetNames.slice(0, MAX_PREVIEW_SHEETS).map((name) => {
          const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
            header: 1,
            defval: '',
            raw: false,
          });
          if (
            rows.length > MAX_PREVIEW_ROWS ||
            rows.some((row) => row.length > MAX_PREVIEW_COLUMNS)
          ) {
            truncated = true;
          }
          return {
            name,
            rows: rows.slice(0, MAX_PREVIEW_ROWS).map((row) =>
              row.slice(0, MAX_PREVIEW_COLUMNS).map((cell) => String(cell ?? ''))
            ),
          };
        });
        setPreview({ kind: 'spreadsheet', sheets, truncated });
        return;
      }

      setPreview({ kind: 'text', content: await file.text() });
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Could not preview this file.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    setPreviewOpen(false);
    setPreview(null);
    setPreviewUrl(null);
    setPreviewError('');
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-6 space-y-5">
        <div>
          <h2 className="font-display text-xl font-bold">Document Upload & Preview</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Choose the academic year, unit, category, and difficulty, then add a Word, PDF, Excel, CSV, or text file (up to 5 MB) to preview it. The preview stays in your browser and does not upload the file to the server.
          </p>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-500">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="doc-year" className="mb-1 block font-medium">1. Academic Year</label>
            <select
              id="doc-year"
              value={yearId}
              onChange={(event) => {
                const nextYearId = Number(event.target.value);
                setYearId(nextYearId);
                setUnitId(units.find((unit) => unit.academicYearId === nextYearId)?.id ?? '');
              }}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {years.map((year) => (
                <option key={year.id} value={year.id}>{year.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="doc-unit" className="mb-1 block font-medium">2. Physics Unit</label>
            <select
              id="doc-unit"
              value={unitId}
              onChange={(event) => setUnitId(event.target.value ? Number(event.target.value) : '')}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">
                {yearUnits.length > 0 ? 'Select a physics unit' : 'No units configured for this year'}
              </option>
              {yearUnits.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  Unit {unit.unitNumber}: {unit.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="doc-cat" className="mb-1 block font-medium">3. Challenge Category</label>
            <select
              id="doc-cat"
              value={category}
              onChange={(event) => setCategory(event.target.value as ChallengeCategory)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {(Object.keys(CHALLENGE_CATEGORY_LABELS) as ChallengeCategory[]).map((value) => (
                <option key={value} value={value}>{CHALLENGE_CATEGORY_LABELS[value]}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="doc-diff" className="mb-1 block font-medium">4. Difficulty</label>
            <select
              id="doc-diff"
              value={difficulty}
              onChange={(event) => setDifficulty(event.target.value as Exclude<Difficulty, 'mixed'>)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="difficult">Difficult</option>
            </select>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".docx,.pdf,.xlsx,.xls,.csv,.txt"
          className="sr-only"
          onChange={(event) => {
            handleFileChange(event.target.files?.[0] ?? null);
            event.target.value = '';
          }}
          tabIndex={-1}
          aria-hidden="true"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>{file ? 'Change File' : 'Add File'}</span>
            </button>

            {file && (
              <div
                role="status"
                className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs"
                title={file.name}
              >
                <FileText className="w-4 h-4 shrink-0 text-cyan-500" />
                <span className="max-w-[min(60vw,28rem)] truncate font-medium">{file.name}</span>
                <span className="shrink-0 text-slate-500">{formatFileSize(file.size)}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={openDocumentPreview}
            disabled={!file || previewLoading}
            className="ml-auto inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Eye className="w-4 h-4" />
            <span>Preview</span>
          </button>
        </div>
      </section>

      {previewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closePreview();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="document-preview-title"
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-white text-slate-900 shadow-2xl dark:bg-[#0D1528] dark:text-slate-100"
          >
            <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-4 dark:border-slate-800">
              <div className="min-w-0">
                <h3 id="document-preview-title" className="font-display text-lg font-bold">
                  Document Preview
                </h3>
                <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400" title={file?.name}>
                  {file?.name} {file && `· ${formatFileSize(file.size)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={closePreview}
                aria-label="Close document preview"
                className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-auto p-4">
              {previewLoading && (
                <p role="status" className="text-sm text-slate-500">Preparing document preview…</p>
              )}
              {previewError && (
                <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-500">
                  {previewError}
                </p>
              )}
              {preview?.kind === 'pdf' && (
                <iframe
                  src={preview.url}
                  title={`Preview of ${file?.name ?? 'PDF document'}`}
                  className="h-[72vh] min-h-[24rem] w-full rounded-lg border border-slate-300 dark:border-slate-700"
                />
              )}
              {preview?.kind === 'text' && (
                <pre className="max-h-[72vh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-4 text-xs dark:bg-slate-900">
                  {preview.content}
                </pre>
              )}
              {preview?.kind === 'spreadsheet' && (
                <div className="space-y-5">
                  {preview.sheets.length === 0 && (
                    <p className="text-sm text-slate-500">This spreadsheet contains no worksheets.</p>
                  )}
                  {preview.sheets.map((sheet) => (
                    <section key={sheet.name} className="space-y-2">
                      <h4 className="text-sm font-semibold">{sheet.name}</h4>
                      <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-300 dark:border-slate-700">
                        <table className="min-w-full border-collapse text-left text-xs">
                          <tbody>
                            {sheet.rows.map((row, rowIndex) => (
                              <tr key={`${sheet.name}-${rowIndex}`}>
                                {row.map((cell, cellIndex) => (
                                  <td
                                    key={`${rowIndex}-${cellIndex}`}
                                    className="max-w-xs border-b border-r border-slate-200 px-3 py-2 align-top dark:border-slate-700"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ))}
                  {preview.truncated && (
                    <p className="text-xs text-amber-600 dark:text-amber-300">
                      Preview is limited to the first 10 sheets, 100 rows, and 20 columns per sheet.
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
