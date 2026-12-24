export default {
  "presets": [
    {
      "preset": "anthropic",
      "name": "Anthropic",
      "kind": "anthropic",
      "baseUrl": "https://api.anthropic.com",
      "keyEnv": "ANTHROPIC_API_KEY",
      "keys": "https://platform.claude.com/settings/keys"
    },
    {
      "preset": "openai",
      "name": "OpenAI",
      "kind": "openai",
      "baseUrl": "https://api.openai.com/v1",
      "keyEnv": "OPENAI_API_KEY",
      "keys": "https://platform.openai.com/api-keys"
    },
    {
      "preset": "gemini",
      "name": "Google Gemini",
      "kind": "gemini",
      "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
      "keyEnv": "GEMINI_API_KEY",
      "keys": "https://aistudio.google.com/apikey"
    },
    {
      "preset": "openrouter",
      "name": "OpenRouter",
      "kind": "openai",
      "baseUrl": "https://openrouter.ai/api/v1",
      "keyEnv": "OPENROUTER_API_KEY",
      "keys": "https://openrouter.ai/keys"
    },
    {
      "preset": "groq",
      "name": "Groq",
      "kind": "openai",
      "baseUrl": "https://api.groq.com/openai/v1",
      "keyEnv": "GROQ_API_KEY",
      "keys": "https://console.groq.com/keys"
    },
    {
      "preset": "mistral",
      "name": "Mistral",
      "kind": "openai",
      "baseUrl": "https://api.mistral.ai/v1",
      "keyEnv": "MISTRAL_API_KEY",
      "keys": "https://console.mistral.ai/api-keys"
    },
    {
      "preset": "deepseek",
      "name": "DeepSeek",
      "kind": "openai",
      "baseUrl": "https://api.deepseek.com",
      "keyEnv": "DEEPSEEK_API_KEY",
      "keys": "https://platform.deepseek.com/api_keys"
    },
    {
      "preset": "xai",
      "name": "xAI",
      "kind": "openai",
      "baseUrl": "https://api.x.ai/v1",
      "keyEnv": "XAI_API_KEY",
      "keys": "https://console.x.ai"
    },
    {
      "preset": "ollama",
      "name": "Ollama (on this computer)",
      "kind": "ollama",
      "baseUrl": "http://127.0.0.1:11434",
      "keyEnv": ""
    },
    {
      "preset": "lmstudio",
      "name": "LM Studio (on this computer)",
      "kind": "openai",
      "baseUrl": "http://127.0.0.1:1234/v1",
      "keyEnv": ""
    },
    {
      "preset": "custom",
      "name": "Any OpenAI-compatible API",
      "kind": "openai",
      "baseUrl": "",
      "keyEnv": ""
    },
    {
      "preset": "claude-code",
      "name": "Claude Code",
      "kind": "agent",
      "agent": "claude"
    },
    {
      "preset": "codex",
      "name": "Codex",
      "kind": "agent",
      "agent": "codex"
    },
    {
      "preset": "gemini-cli",
      "name": "Gemini CLI",
      "kind": "agent",
      "agent": "gemini"
    },
    {
      "preset": "command",
      "name": "Any command-line agent",
      "kind": "agent",
      "agent": "custom",
      "command": ""
    }
  ],
  "demoModels": [
    {
      "id": "demo-quick",
      "context": 8000
    },
    {
      "id": "demo-careful",
      "context": 32000
    },
    {
      "id": "demo-coder",
      "context": 64000
    }
  ],
  "themes": [
    {
      "id": "silverline",
      "name": "Silverline",
      "appearance": "dark",
      "art": "contours",
      "colors": {
        "canvas": "#050607",
        "glass": "#0b0d0f9e",
        "panel": "#0c0e10",
        "line": "#ffffff1f",
        "text": "#f2f3f4",
        "muted": "#a9afb5",
        "accent": "#c9d1d6",
        "accentText": "#07090a",
        "fill": "#dfe5e8",
        "warn": "#ffb84d",
        "bad": "#ff8a8a",
        "code": "#08090a"
      }
    },
    {
      "id": "slate",
      "name": "Slate",
      "appearance": "dark",
      "art": "none",
      "colors": {
        "canvas": "#16191c",
        "glass": "#1e2226f2",
        "panel": "#1e2226",
        "line": "#ffffff1a",
        "text": "#eef0f2",
        "muted": "#a4abb2",
        "accent": "#b9c4cc",
        "accentText": "#101316",
        "fill": "#cdd6dc",
        "warn": "#ffb84d",
        "bad": "#ff8a8a",
        "code": "#101316"
      }
    },
    {
      "id": "daybreak",
      "name": "Daybreak",
      "appearance": "light",
      "art": "contours",
      "colors": {
        "canvas": "#eceef0",
        "glass": "#ffffffb8",
        "panel": "#ffffff",
        "line": "#0000001f",
        "text": "#14181b",
        "muted": "#4f5961",
        "accent": "#27313a",
        "accentText": "#ffffff",
        "fill": "#27313a",
        "warn": "#8a5200",
        "bad": "#a3262a",
        "code": "#f3f4f6"
      }
    }
  ],
  "skills": [
    {
      "id": "tandemdesk/check-before-done",
      "name": "check-before-done",
      "description": "Before saying something works, say what was actually checked and what was not.",
      "source": "tandemdesk",
      "cut": false,
      "size": 731
    },
    {
      "id": "tandemdesk/plain-answer",
      "name": "plain-answer",
      "description": "Answer first, in plain words, with no filler. For people who want the result, not the tour.",
      "source": "tandemdesk",
      "cut": false,
      "size": 656
    },
    {
      "id": "tandemdesk/second-opinion",
      "name": "second-opinion",
      "description": "For side-by-side use. Each model flags where another model would be most likely to disagree with it.",
      "source": "tandemdesk",
      "cut": false,
      "size": 662
    }
  ]
};
