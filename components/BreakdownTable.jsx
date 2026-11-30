'use client';

/**
 * One attendance breakdown: a row per answer, with how many of those people
 * actually turned up.
 *
 * Presentational only: it is handed finished rows and a download handler.
 *
 * The turnout percentage is the point of the table, so on a narrow screen it
 * is the Absent column that goes (it is Registered minus Present) and the bar
 * that goes with it. An organiser reading this at the door is on a phone.
 */
export default function BreakdownTable({ analysis, onDownload }) {
  return (
    <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl overflow-hidden">
      <div className="px-4 sm:px-5 py-3 border-b border-[#c0bfb9] bg-[#e8e7e1] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-[#546048] uppercase tracking-widest">
            Attendance by {analysis.label}
          </p>
          {analysis.multi && (
            <p className="text-xs text-[#546048] mt-0.5">
              People could pick more than one, so these add up to more than the guest list.
            </p>
          )}
          {analysis.note && <p className="text-xs text-[#546048] mt-0.5">{analysis.note}</p>}
        </div>
        <button
          onClick={onDownload}
          className="text-xs font-bold text-[#2a3b19] hover:underline whitespace-nowrap flex-shrink-0"
        >
          ⬇ CSV
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-[#546048] uppercase tracking-wider">
            <tr className="border-b border-[#c0bfb9]">
              <th className="px-4 sm:px-5 py-2 text-left font-bold">{analysis.label}</th>
              <th className="px-2 sm:px-3 py-2 text-right font-bold">Reg.</th>
              <th className="px-2 sm:px-3 py-2 text-right font-bold">Present</th>
              <th className="px-3 py-2 text-right font-bold hidden sm:table-cell">Absent</th>
              <th className="px-4 sm:px-5 py-2 text-right sm:text-left font-bold sm:w-32">Turnout</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#c0bfb9]">
            {analysis.rows.map(r => (
              <tr key={r.option} className={r.registered === 0 ? 'opacity-60' : undefined}>
                <td className="px-4 sm:px-5 py-2.5 font-semibold text-[#1c2410]">{r.option}</td>
                <td className="px-2 sm:px-3 py-2.5 text-right text-[#546048]">{r.registered}</td>
                <td className="px-2 sm:px-3 py-2.5 text-right font-bold text-[#2a3b19]">{r.present}</td>
                <td className="px-3 py-2.5 text-right text-[#546048] hidden sm:table-cell">{r.absent}</td>
                <td className="px-4 sm:px-5 py-2.5">
                  {r.registered === 0 ? (
                    <span className="block text-xs text-[#546048] text-right sm:text-left whitespace-nowrap">
                      {/* the short form is all that fits on a phone */}
                      <span className="sm:hidden">—</span>
                      <span className="hidden sm:inline">sent nobody</span>
                    </span>
                  ) : (
                    <div className="flex items-center gap-2 justify-end sm:justify-start">
                      {/* The bar is the first thing to go on a narrow screen;
                          the number it illustrates stays. */}
                      <div className="hidden sm:block flex-1 h-1.5 bg-[#dddcd7] rounded-full overflow-hidden min-w-12">
                        <div
                          className="h-full bg-[#7ab648]"
                          /* share of this group that came; the group's own
                             size is the Registered column */
                          style={{ width: `${r.rate}%` }}
                        />
                      </div>
                      <span className="text-xs font-bold text-[#546048] w-9 text-right">{r.rate}%</span>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
