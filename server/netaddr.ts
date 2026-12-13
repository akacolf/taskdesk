// Addresses that are this machine or a network behind it (loopback, private, CGNAT/tailnet, link-local, multicast):
// a request the service makes for a person must not reach them (email.ts's mail servers, a custom speech address).
import net from 'node:net';

// Node's BlockList reads every spelling of an address (0:0:0:0:0:0:0:1 is ::1) and checks an IPv4-mapped one
// (::ffff:7f00:1) against the IPv4 ranges.
const INTERNAL = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8], ['100.64.0.0', 10], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) INTERNAL.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) INTERNAL.addSubnet(a, n, 'ipv6');

export function internalAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return INTERNAL.check(ip, 'ipv4');
  return net.isIPv6(ip) && INTERNAL.check(ip, 'ipv6');
}
