# Project serials

Decided by the owner on 21 December 2026.

## In use now: `FH01178-026`

The same serial the club keeps in its Excel files.

| Part | Example | Meaning |
|---|---|---|
| Letters | `FH` | `FH` H-Full and H-Half, `FM` M-Full and M-Half, `FS` Solar |
| Donors | `01` | Donors attached to the project. Starts at `00`; each new donor adds one, a second donation from the same donor does not |
| Number | `178` | The project's number in its series; at least 2 digits (`FS0150-026` is number 50), never restarts, never changes |
| Year | `-026` | The year the project was added |

- `FH`, `FM` and `FS` each count on their own. H-Full and H-Half share one count, and so do M-Full and M-Half.
- A donor is attached when one of their donations is allocated to the project. Closed projects take no new allocations, so
  their serial stays as it is.
- The counts continue from the club's Excel file of 21 December 2026: last used `FH` 183, `FM` 1060, `FS` 50. If Excel moves on
  before the system takes over, an administrator raises the number in Admin → Lookups.
- Three numbers in that file are typing mistakes and were left out: `FM012519-026` (should be 519), `FM016776-026` (probably 676)
  and `FS01120-026` (should be 20).
- A project can change between Full and Half, but cannot leave its series.
- Other types, projects without a type, and projects added before this keep `HP-2026-0001`.
- **An earlier document can show a lower donor count.** A receipt printed at `FH01178-026` stays as printed when the project
  becomes `FH02178-026`. Searching for either finds the project.
- **Two serials can read the same** (10 donors on number 1178, 101 donors on number 178: both `FH101178-026`). The system
  tells projects apart by series and number, not by the text.
- Completion reports leave the donor count out: `CR-FH-178-2026`.

Built in migrations `0057` and `0058`, `packages/shared/src/project-serials.ts` and `backend/src/modules/projects/series.ts`.

## Possible later: `FHF-00-0178-2026-Q4`

**Not built. Do not build it until the owner asks.** The owner may change to it in the near future; for now the system matches
the Excel files. The full proposal is `Project_Serial_Proposal.pdf` in the project root.

| Part | Example | Meaning |
|---|---|---|
| Letters | `FHF` | `FHF` H-Full, `FHH` H-Half, `FMF` M-Full, `FMH` M-Half, `FS` Solar |
| Donors | `00` | As now |
| Number | `0178` | As now, 4 digits |
| Year and quarter | `2026-Q4` | Year and calendar quarter the project was added |

Everything it needs is already stored: series, number and year (`projects.serial_series`, `serial_no`, `serial_year`), Full or
Half (`project_type`), and the quarter (`created_at`). The change is a new `project_serial()` function and one update of existing
codes. No project needs a new number.
