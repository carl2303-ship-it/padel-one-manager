/** Print-friendly paper checklist for tournament inscritos (Manager Lite + full). */

export interface TournamentPrintPlayer {
  name: string;
  phone_number?: string | null;
  /** Club member — marked with * on the print checklist (different price). */
  is_member?: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Same alphabetical order as Manager lists (nome, PT). */
export function sortPlayersAlphabetically<T extends { name: string }>(players: T[]): T[] {
  return [...players].sort((a, b) =>
    (a.name || '').localeCompare(b.name || '', 'pt', { sensitivity: 'base' }),
  );
}

export function printTournamentPlayerChecklist(options: {
  tournamentName: string;
  dateLabel?: string;
  players: TournamentPrintPlayer[];
}): void {
  const { tournamentName, dateLabel, players } = options;
  const sorted = sortPlayersAlphabetically(players);

  const hasMembers = sorted.some(p => p.is_member);

  const rows = sorted
    .map((player, index) => {
      const name = escapeHtml(player.name || '—');
      const memberMark = player.is_member ? ' <span class="member-mark">*</span>' : '';
      const phone = escapeHtml(player.phone_number || '—');
      return `
        <tr>
          <td class="num">${index + 1}</td>
          <td class="name">${name}${memberMark}</td>
          <td class="phone">${phone}</td>
          <td class="check"><span class="box"></span></td>
          <td class="check"><span class="box"></span></td>
        </tr>`;
    })
    .join('');

  const subtitleParts = [
    dateLabel,
    `${sorted.length} jogador${sorted.length === 1 ? '' : 'es'}`,
  ].filter(Boolean);

  const existing = document.getElementById('tournament-player-list-print-iframe');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'tournament-player-list-print-iframe';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = 'none';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    alert('Não foi possível preparar a impressão.');
    return;
  }

  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="pt">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(tournamentName)} — Lista de jogadores</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Georgia, 'Times New Roman', serif;
      color: #111;
      padding: 18mm 14mm;
      font-size: 11pt;
      line-height: 1.35;
    }
    h1 {
      font-size: 18pt;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .subtitle {
      font-size: 10pt;
      color: #444;
      margin-bottom: ${hasMembers ? '4px' : '12px'};
      ${hasMembers ? '' : 'padding-bottom: 8px; border-bottom: 1.5pt solid #111;'}
    }
    .legend {
      font-size: 10pt;
      color: #111;
      margin-bottom: 12px;
      padding-bottom: 8px;
      border-bottom: 1.5pt solid #111;
    }
    .member-mark { font-weight: 700; }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th, td {
      border-bottom: 0.5pt solid #999;
      padding: 6px 4px;
      vertical-align: middle;
    }
    th {
      text-align: left;
      font-size: 9pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1.5pt solid #111;
      padding-bottom: 8px;
    }
    th.check, td.check { text-align: center; width: 14%; }
    td.num { width: 6%; color: #666; font-size: 9pt; }
    td.name { font-weight: 600; }
    td.phone { width: 22%; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 10pt; }
    .box {
      display: inline-block;
      width: 14px;
      height: 14px;
      border: 1.5pt solid #111;
      vertical-align: middle;
    }
    tr { page-break-inside: avoid; }
    @page { margin: 12mm; }
  </style>
</head>
<body>
  <h1>${escapeHtml(tournamentName)}</h1>
  <p class="subtitle">${escapeHtml(subtitleParts.join(' · '))}</p>
  ${hasMembers ? '<p class="legend">* = membro</p>' : ''}
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Nome</th>
        <th>Telefone</th>
        <th class="check">Check-in</th>
        <th class="check">Pago</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="5">Nenhum jogador inscrito</td></tr>'}
    </tbody>
  </table>
</body>
</html>`);
  doc.close();

  const runPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 1000);
    }
  };

  // Give the iframe a tick to layout before opening the print dialog.
  window.setTimeout(runPrint, 50);
}
