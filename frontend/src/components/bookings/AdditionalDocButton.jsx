import { ChevronDown, FileText } from 'lucide-react'
import { openBookingVendorArtifact } from '../../utils/openVendorDocument'

export default function AdditionalDocButton({ bookingId, files = [], checking, visible }) {
  if (!visible && !files.length) return null

  const close = event => { event.currentTarget.closest('details').open = false }
  return (
    <details
      className="relative"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary className="flex cursor-pointer list-none select-none items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-[12px] font-bold text-indigo-900 hover:bg-indigo-100 [&::-webkit-details-marker]:hidden">
        <FileText className="h-3.5 w-3.5" /> Additional Doc <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </summary>
      <div className="absolute left-0 z-30 mt-1 max-h-64 w-64 max-w-[85vw] overflow-auto rounded-xl border border-border bg-surface p-1.5 shadow-lg">
        {files.length > 0 ? (
          <ul aria-label="Additional vendor documents">
            {files.map(file => (
              <li key={file.id}>
                {file.url ? (
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={close}
                    className="block w-full rounded-lg px-2.5 py-2 text-left text-xs font-medium text-navy hover:bg-surface-hover"
                    title={file.filename}
                  >
                    {file.title}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={event => {
                      close(event)
                      openBookingVendorArtifact(bookingId, file)
                    }}
                    className="block w-full rounded-lg px-2.5 py-2 text-left text-xs font-medium text-navy hover:bg-surface-hover"
                    title={file.filename}
                  >
                    {file.title}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-2.5 py-2 text-xs text-text-secondary" role="status">
            {checking ? 'Checking for additional documents…' : 'No additional documents available.'}
          </p>
        )}
      </div>
    </details>
  )
}
