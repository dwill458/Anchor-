import { isSafeSvg } from '../svgSafety';

describe('isSafeSvg', () => {
  const realisticSigil = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 400 400">',
    '<defs>',
    '<radialGradient id="glow"><stop offset="0%" stop-color="#D4AF37"/><stop offset="100%" stop-color="#000" stop-opacity="0"/></radialGradient>',
    '<filter id="blur"><feGaussianBlur stdDeviation="3"/></filter>',
    '<clipPath id="clip"><circle cx="200" cy="200" r="180"/></clipPath>',
    '</defs>',
    '<g clip-path="url(#clip)" filter="url( \'#blur\' )">',
    '<circle cx="200" cy="200" r="160" fill="url(#glow)"/>',
    '<path d="M100 200 L300 200 M200 100 L200 300" stroke="#D4AF37" stroke-width="4"/>',
    '<polygon points="200,80 320,300 80,300" fill="none" stroke="#fff"/>',
    '<use href="#clip"/>',
    '<text x="200" y="380" text-anchor="middle">calm</text>',
    '</g>',
    '</svg>',
  ].join('');

  it('accepts a self-contained sigil with gradients, filters, clip paths and local references', () => {
    expect(isSafeSvg(realisticSigil)).toBe(true);
  });

  it.each([
    ['script element', '<svg><script>alert(1)</script></svg>'],
    ['event handler after a slash', '<svg/onload=alert(1)>'],
    ['event handler after a quote', '<svg><rect width="1"onclick="alert(1)"/></svg>'],
    ['javascript: link', '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>'],
    ['entity-encoded javascript: link', '<svg><a href="&#106;avascript:alert(1)"><text>x</text></a></svg>'],
    ['hex-entity javascript: link', '<svg><a href="&#x6A;avascript:alert(1)"><text>x</text></a></svg>'],
    ['tab-split javascript: link', '<svg><a href="java\tscript:alert(1)"><text>x</text></a></svg>'],
    ['data: URI in use', '<svg><use href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>'],
    ['protocol-relative use', '<svg><use href="//evil.example/x.svg#a"/></svg>'],
    ['https image', '<svg><image xlink:href="https://evil.example/track.png"/></svg>'],
    ['unquoted external href', '<svg><use href=https://evil.example/x.svg#a /></svg>'],
    ['@import in a style element', '<svg><style>@import url(https://evil.example/x.css);</style></svg>'],
    ['external CSS url()', '<svg><rect style="fill:url(https://evil.example/x)"/></svg>'],
    ['foreignObject', '<svg><foreignObject><div>hi</div></foreignObject></svg>'],
    ['entity declaration', '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>'],
    ['set element that can rewrite an href', '<svg><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>'],
  ])('rejects %s', (_label, svg) => {
    expect(isSafeSvg(svg)).toBe(false);
  });

  it('rejects non-string input', () => {
    expect(isSafeSvg(undefined as unknown as string)).toBe(false);
  });
});
