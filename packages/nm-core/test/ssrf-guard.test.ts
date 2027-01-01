import { describe, expect, it } from 'vitest'
import { OutboundUrlError, assertSafeOutboundUrl, isPrivateOrLocalUrl } from '../src/index.js'

describe('SSRF outbound URL guard', () => {
  it('allows public http(s) URLs and rejects credentials or non-http protocols', () => {
    expect(assertSafeOutboundUrl('https://api.openai.com/v1').hostname).toBe('api.openai.com')
    expect(assertSafeOutboundUrl('https://hooks.example.com/alert?token=abc').hostname).toBe('hooks.example.com')
    expect(() => assertSafeOutboundUrl('ftp://example.com/file')).toThrow(OutboundUrlError)
    expect(() => assertSafeOutboundUrl('file:///etc/passwd')).toThrow(OutboundUrlError)
    expect(() => assertSafeOutboundUrl('https://user:pass@example.com/v1')).toThrow(OutboundUrlError)
    expect(() => assertSafeOutboundUrl('https://example.com', { allowHttp: false })).not.toThrow()
    expect(() => assertSafeOutboundUrl('http://example.com', { allowHttp: false })).toThrow(OutboundUrlError)
  })

  it('blocks loopback, private, link-local, metadata and IPv6 local addresses', () => {
    const blocked = [
      'http://localhost:8080/admin',
      'http://foo.localhost/',
      'http://127.0.0.1:6379/',
      'http://10.0.0.5/api',
      'http://172.16.3.4/api',
      'http://192.168.1.10/api',
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal/computeMetadata/v1',
      'http://metadata/',
      'http://100.64.0.1/',
      'http://0.0.0.0/',
      'http://[::1]/',
      'http://[fd00::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/'
    ]
    for (const url of blocked) {
      expect(() => assertSafeOutboundUrl(url), url).toThrow(OutboundUrlError)
      expect(isPrivateOrLocalUrl(url), url).toBe(true)
    }
    expect(isPrivateOrLocalUrl('https://api.openai.com/v1')).toBe(false)
  })

  it('allows private/loopback URLs only when explicitly enabled and still blocks metadata', () => {
    expect(assertSafeOutboundUrl('http://127.0.0.1:11434/v1', { allowPrivate: true }).hostname).toBe('127.0.0.1')
    expect(assertSafeOutboundUrl('http://192.168.1.5:8000/v1', { allowPrivate: true }).hostname).toBe('192.168.1.5')
    expect(() => assertSafeOutboundUrl('http://169.254.169.254/latest', { allowPrivate: true })).toThrow(OutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://metadata.google.internal/', { allowPrivate: true })).toThrow(OutboundUrlError)
  })
})
