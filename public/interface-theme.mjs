export const originalTheme = Object.freeze({
  sidebar: '#fbfcf9', top: '#fbfcf9', page: '#f5f7f3', banner: '#15503e', primary: '#145442'
});
export const isHexColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const channels = color => color.match(/[0-9a-f]{2}/gi).map(channel => Number.parseInt(channel, 16));
const hex = values => '#' + values.map(value => Math.round(value).toString(16).padStart(2, '0')).join('');

function blend(from, to, amount) {
  const target = channels(to);
  return hex(channels(from).map((value, index) => value * (1 - amount) + target[index] * amount));
}

function luminance(color) {
  const [red, green, blue] = channels(color).map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * red + .7152 * green + .0722 * blue;
}

export function contrast(a, b) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
}

function ink(background) {
  return contrast(background, '#000000') >= contrast(background, '#ffffff') ? '#000000' : '#ffffff';
}

export function themeTokens(theme = originalTheme) {
  const { sidebar, top, banner, primary, page } = { ...originalTheme, ...theme };
  const shade = color => blend(color, ink(color), .09);
  const primaryHover = shade(primary);
  const sidebarHover = shade(sidebar);
  const topHover = shade(top);
  // The open page stays visible in the menu when both colours are close.
  const active = contrast(primary, sidebar) >= 1.5 ? primary : blend(sidebar, ink(sidebar), .24);
  const activeHover = shade(active);
  const tint = blend('#ffffff', primary, .1);
  let link = primary;
  for (let step = 1; contrast(link, tint) < 4.5 || contrast(link, '#f5f7f3') < 4.5; step++) {
    link = blend(primary, '#000000', step / 20);
  }
  // Titles and links sit directly on the page background.
  const onPage = color => contrast(color, page) >= 4.5 ? color : ink(page);
  return {
    '--canvas': page, '--canvas-ink': onPage('#172b23'), '--canvas-muted': onPage('#58695f'), '--canvas-link': onPage(link),
    '--side': sidebar, '--side-ink': ink(sidebar), '--side-hover': sidebarHover, '--side-hover-ink': ink(sidebarHover),
    '--side-active': active, '--side-active-ink': ink(active), '--side-active-hover': activeHover, '--side-active-hover-ink': ink(activeHover),
    '--top': top, '--top-ink': ink(top), '--top-hover': topHover, '--top-hover-ink': ink(topHover),
    '--hero': banner, '--hero-ink': ink(banner),
    '--green': primary, '--on-primary': ink(primary), '--primary-hover': primaryHover,
    '--on-primary-hover': ink(primaryHover), '--link': link, '--tint': tint
  };
}
