export function tools(context) {
  const allowList = Array.isArray(context?.config?.enabledTools) ? context.config.enabledTools : null
  const definitions = [
    {
      name: 'current_time',
      description: 'Return the current UTC timestamp and requested timezone label.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          timezone: { type: 'string', maxLength: 64, description: 'IANA timezone label' }
        }
      },
      outputSchema: {
        type: 'object',
        required: ['iso', 'timezone'],
        properties: {
          iso: { type: 'string' },
          timezone: { type: 'string' }
        }
      },
      handler(args) {
        return {
          iso: new Date().toISOString(),
          timezone: typeof args.timezone === 'string' && args.timezone !== '' ? args.timezone : 'UTC'
        }
      }
    },
    {
      name: 'json_format',
      description: 'Pretty-print an arbitrary JSON value.',
      inputSchema: {
        type: 'object',
        required: ['value'],
        additionalProperties: false,
        properties: {
          value: {}
        }
      },
      outputSchema: {
        type: 'object',
        required: ['formatted'],
        properties: {
          formatted: { type: 'string' }
        }
      },
      handler(args) {
        return { formatted: JSON.stringify(args.value ?? null, null, 2) }
      }
    },
    {
      name: 'text_stats',
      description: 'Count characters, words and lines in a text string.',
      inputSchema: {
        type: 'object',
        required: ['text'],
        additionalProperties: false,
        properties: {
          text: { type: 'string', maxLength: 100000 }
        }
      },
      outputSchema: {
        type: 'object',
        required: ['characters', 'words', 'lines'],
        properties: {
          characters: { type: 'integer' },
          words: { type: 'integer' },
          lines: { type: 'integer' }
        }
      },
      handler(args) {
        const text = String(args.text ?? '')
        return {
          characters: text.length,
          words: text.trim() === '' ? 0 : text.trim().split(/\s+/).length,
          lines: text === '' ? 0 : text.split(/\r?\n/).length
        }
      }
    }
  ]
  return allowList === null ? definitions : definitions.filter((tool) => allowList.includes(tool.name))
}
