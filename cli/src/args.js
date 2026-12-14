import { usageError } from './errors.js';

const GLOBAL_OPTIONS = Object.freeze({
  server: { value: true },
  token: { value: true },
  json: { value: false },
  help: { value: false, aliases: ['-h'] }
});

const COMMAND_OPTIONS = Object.freeze({
  login: {
    username: { value: true },
    password: { value: true }
  },
  search: {
    limit: { value: true }
  },
  'page.list': {
    space: { value: true }
  },
  'page.create': {
    space: { value: true },
    title: { value: true },
    parent: { value: true },
    content: { value: true },
    'content-file': { value: true }
  },
  'page.update': {
    title: { value: true },
    content: { value: true },
    'content-file': { value: true },
    revision: { value: true }
  },
  'comment.add': {
    body: { value: true },
    'reply-to': { value: true }
  }
});

const COMMANDS = Object.freeze({
  login: { words: ['login'], terminal: true },
  whoami: { words: ['whoami'], terminal: true },
  logout: { words: ['logout'], terminal: true },
  search: { words: ['search'], terminal: true },
  page: {
    words: ['page'],
    children: {
      get: { words: ['page', 'get'], terminal: true },
      list: { words: ['page', 'list'], terminal: true },
      create: { words: ['page', 'create'], terminal: true },
      update: { words: ['page', 'update'], terminal: true }
    }
  },
  comment: {
    words: ['comment'],
    children: {
      list: { words: ['comment', 'list'], terminal: true },
      add: { words: ['comment', 'add'], terminal: true },
      delete: { words: ['comment', 'delete'], terminal: true }
    }
  },
  help: { words: ['help'], terminal: true }
});

function hasHelpFlag(argv) {
  return argv.some((token) => token === '--help' || token === '-h');
}

function findFirstNonOption(tokens, start) {
  for (let index = start; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '--') {
      return index + 1 < tokens.length ? { value: tokens[index + 1], index: index + 1 } : null;
    }
    if (!token.startsWith('-')) return { value: token, index };
    const equal = token.indexOf('=');
    const name = equal >= 0 ? token.slice(0, equal) : token;
    const option = optionDefinition(name);
    if (equal < 0 && option?.value) index += 1;
  }
  return null;
}

function optionDefinition(name) {
  const normalized = name === '-h' ? '-h' : name.startsWith('--') ? name.slice(2) : name;
  if (normalized === '-h') return { key: 'help', ...GLOBAL_OPTIONS.help };
  if (Object.hasOwn(GLOBAL_OPTIONS, normalized)) {
    return { key: normalized, ...GLOBAL_OPTIONS[normalized] };
  }
  return null;
}

function commandDefinition(root) {
  return Object.hasOwn(COMMANDS, root) ? COMMANDS[root] : null;
}

function identifyCommand(argv) {
  const first = findFirstNonOption(argv, 0);
  if (!first) {
    return hasHelpFlag(argv)
      ? { key: null, words: [], definition: null }
      : { key: null, words: [], definition: null };
  }
  const definition = commandDefinition(first.value);
  if (!definition) throw usageError(`未知命令 ${first.value}。运行 kb --help 查看用法`);
  if (definition.terminal) {
    return { key: first.value, words: definition.words, definition };
  }

  const second = findFirstNonOption(argv, first.index + 1);
  if (second) {
    if (!Object.hasOwn(definition.children, second.value)) {
      throw usageError(`未知命令 ${first.value} ${second.value}。运行 kb help ${first.value} 查看用法`);
    }
    const child = definition.children[second.value];
    return {
      key: `${first.value}.${second.value}`,
      words: child.words,
      definition: child
    };
  }
  if (hasHelpFlag(argv)) {
    return { key: first.value, words: definition.words, definition };
  }
  throw usageError(`缺少 ${first.value} 子命令。运行 kb help ${first.value} 查看用法`);
}

function optionsFor(commandKey) {
  const definitions = new Map();
  for (const [name, definition] of Object.entries(GLOBAL_OPTIONS)) {
    definitions.set(name, { key: name, ...definition });
  }
  definitions.set('-h', { key: 'help', value: false });
  if (commandKey && Object.hasOwn(COMMAND_OPTIONS, commandKey)) {
    for (const [name, definition] of Object.entries(COMMAND_OPTIONS[commandKey])) {
      definitions.set(name, { key: name, ...definition });
    }
  }
  return definitions;
}

function parseOptions(argv, allowed) {
  const options = {};
  const positionals = [];
  let positionalOnly = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (positionalOnly) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      positionalOnly = true;
      continue;
    }
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }

    const equal = token.indexOf('=');
    const rawName = equal >= 0 ? token.slice(0, equal) : token;
    const name =
      rawName === '-h' ? '-h' : rawName.startsWith('--') ? rawName.slice(2) : rawName;
    const inlineValue = equal >= 0 ? token.slice(equal + 1) : undefined;
    const definition = allowed.get(name);
    if (!definition) throw usageError(`未知选项 ${rawName}`);
    if (Object.hasOwn(options, definition.key)) {
      throw usageError(`选项 ${rawName} 重复给出`);
    }

    if (definition.value) {
      let value = inlineValue;
      if (value === undefined) {
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('-')) {
          throw usageError(`选项 ${rawName} 缺少值`);
        }
        value = next;
        index += 1;
      }
      options[definition.key] = value;
    } else {
      if (inlineValue !== undefined) throw usageError(`选项 ${rawName} 不接受值`);
      options[definition.key] = true;
    }
  }

  return { options, positionals };
}

export function parseInvocation(argv) {
  if (!Array.isArray(argv)) throw new TypeError('argv must be an array');
  const command = identifyCommand(argv);
  const { options, positionals } = parseOptions(argv, optionsFor(command.key));

  for (const word of command.words) {
    if (positionals[0] !== word) {
      throw usageError(`命令解析失败，期望 ${command.words.join(' ')}`);
    }
    positionals.shift();
  }

  return {
    command: command.key,
    commandWords: command.words,
    options,
    positionals,
    json: options.json === true,
    help: options.help === true
  };
}

export function isJsonRequested(argv) {
  return argv.includes('--json');
}

export { COMMANDS };
