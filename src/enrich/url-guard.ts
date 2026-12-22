import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const blocked4 = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) {
  blocked4.addSubnet(net, prefix, 'ipv4');
}
// For IPv6 it is safer to allow only global unicast, minus the ranges that wrap an IPv4 address.
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const tunnels6 = new BlockList();
tunnels6.addSubnet('2002::', 16, 'ipv6');
tunnels6.addSubnet('2001::', 32, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked4.check(ip, 'ipv4');
  if (family === 6) return global6.check(ip, 'ipv6') && !tunnels6.check(ip, 'ipv6');
  return false;
}

export type Allow = (ip: string) => boolean;

/** A DNS lookup that only ever hands out allowed addresses, so the checked address is the one connected to. */
export const guardedLookup = (allow: Allow): LookupFunction => (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (!addresses.length || !addresses.every((a) => allow(a.address))) return callback(new Error(`blocked address for ${hostname}`), '', 0);
    if (options.all) return (callback as (e: null, a: typeof addresses) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

/** Parses a URL and refuses anything that is not a web page on an allowed host and port. */
export function checkedUrl(raw: string, allow: Allow, ports: number[]): URL {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('blocked scheme');
  if (url.port && !ports.includes(Number(url.port))) throw new Error('blocked port');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Node skips the lookup for literal addresses, so they are checked here.
  if (isIP(host) && !allow(host)) throw new Error('blocked address');
  return url;
}
