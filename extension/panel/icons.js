// Упрощённые иконки сетей (SVG, лежат локально — без загрузки с внешних серверов)
const diamond = (fill = '#fff') =>
  `<path d="M8 2.2 4.6 8.1 8 10.1l3.4-2L8 2.2Z" fill="${fill}"/><path d="M8 10.8 4.6 8.8 8 13.8l3.4-5L8 10.8Z" fill="${fill}" fill-opacity=".75"/>`;

const SVG = {
  mainnet: `<circle cx="8" cy="8" r="8" fill="#627EEA"/>${diamond()}`,
  hoodi: `<circle cx="8" cy="8" r="8" fill="#7A8699"/>${diamond('#FFE9A8')}`,
  optimism: `<circle cx="8" cy="8" r="8" fill="#FF0420"/><text x="8" y="10.6" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="6.6" fill="#fff">OP</text>`,
  base: `<circle cx="8" cy="8" r="8" fill="#0052FF"/><circle cx="8" cy="8" r="4.6" fill="#fff"/><rect x="2.6" y="7.25" width="5.4" height="1.5" fill="#0052FF"/>`,
  arbitrum: `<circle cx="8" cy="8" r="8" fill="#213147"/><path d="M5.2 12 8 4l2.8 8" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.2 12 9.3 6.2" fill="none" stroke="#12AAFF" stroke-width="1.5" stroke-linecap="round"/>`,
  linea: `<circle cx="8" cy="8" r="8" fill="#121212"/><path d="M5.6 4.2v7.4h5" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="square"/><circle cx="10.6" cy="5" r="1.3" fill="#61DFFF"/>`,
};

/** <span class="net-icon"> с SVG сети (или пустой кружок для неизвестной сети). */
export function netIcon(network, size = 14) {
  const span = document.createElement('span');
  span.className = 'net-icon';
  const body = SVG[network] ?? '<circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/>';
  span.innerHTML = `<svg viewBox="0 0 16 16" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;
  return span;
}

/** Иконка + название сети. */
export function netBadge(network, label) {
  const span = document.createElement('span');
  span.className = 'net-badge';
  span.append(netIcon(network), document.createTextNode(label ?? network));
  return span;
}
