// OCapN locator URIs, per the draft Locators specification:
//   peer:      ocapn://<designator>.<transport>[?hint=value&...]
//   sturdyref: ocapn://<designator>.<transport>/s/<base64url swissnum>[?hints]

const toBase64Url = bytes =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

const fromBase64Url = text =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c =>
    c.charCodeAt(0),
  );

/**
 * @param {{designator: string, transport: string, hints?: Record<string, string> | false}} location
 * @param {Uint8Array} [swissnum]
 */
export const formatUri = ({ designator, transport, hints }, swissnum) => {
  let uri = `ocapn://${designator}.${transport}`;
  if (swissnum) uri += `/s/${toBase64Url(swissnum)}`;
  const keys = hints ? Object.keys(hints).sort() : [];
  if (keys.length) {
    uri += `?${keys
      .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(hints[k]))}`)
      .join('&')}`;
  }
  return uri;
};

/** @param {string} uri */
export const parseUri = uri => {
  const match = /^ocapn:\/\/([^/?#]+)\.([^./?#]+)(?:\/s\/([A-Za-z0-9_-]+))?\/?(?:\?([^#]*))?$/.exec(
    uri,
  );
  if (!match) throw TypeError(`Not an OCapN URI: ${uri}`);
  const [, designator, transport, swiss, query] = match;
  const hints = {};
  for (const pair of query ? query.split('&') : []) {
    const [k, v = ''] = pair.split('=');
    if (k) hints[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return {
    location: {
      type: 'ocapn-peer',
      designator,
      transport,
      hints: Object.keys(hints).length ? hints : false,
    },
    swissnum: swiss === undefined ? undefined : fromBase64Url(swiss),
  };
};
