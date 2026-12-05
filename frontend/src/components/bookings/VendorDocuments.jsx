import { Download, ExternalLink, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import { bookingsApi } from '../../api/bookings.api'

const fileActionClass = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-navy hover:bg-surface-hover'

export default function VendorDocuments({ bookingId, artifacts, onRefresh, refreshing }) {
  if (!artifacts?.canRefresh && !artifacts?.documents?.length) return null

  const download = async (file) => {
    const toastId = toast.loading('Downloading vendor document…')
    try {
      const { data: blob } = await bookingsApi.downloadVendorArtifact(bookingId, file.id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file.filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success('Vendor document downloaded', { id: toastId })
    } catch {
      toast.error('This vendor document could not be downloaded.', { id: toastId })
    }
  }

  return (
    <section className="rounded-xl border border-border bg-surface px-4 py-3" aria-labelledby="vendor-documents-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="vendor-documents-title" className="text-sm font-bold text-text-primary">Vendor documents</h2>
        {artifacts.canRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-navy hover:bg-surface-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing…' : 'Refresh carrier details'}
          </button>
        )}
      </div>
      {artifacts.warning && <p className="mt-2 text-xs text-amber-800" role="status">{artifacts.warning}</p>}
      {artifacts.documents.length ? (
        <ul className="mt-2 divide-y divide-border">
          {artifacts.documents.map(file => (
            <li key={file.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-text-primary">{file.title}</p>
                <p className="truncate text-[11px] text-text-secondary" title={file.filename}>{file.filename}</p>
              </div>
              {file.url ? (
                <a href={file.url} target="_blank" rel="noopener noreferrer" download={file.filename}
                  className={fileActionClass} aria-label={`Open vendor file ${file.filename}`}>
                  <ExternalLink className="h-3.5 w-3.5" /> Open file
                </a>
              ) : (
                <button type="button" onClick={() => download(file)} className={fileActionClass}
                  aria-label={`Download ${file.filename}`}>
                  <Download className="h-3.5 w-3.5" /> Download
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : !artifacts.warning && (
        <p className="mt-2 text-xs text-text-secondary">The carrier has not returned any documents yet.</p>
      )}
    </section>
  )
}
