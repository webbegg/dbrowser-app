import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out'] },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  {
    // Primitives and helpers copied from t3code (MIT). Upstream lints them with a
    // different toolchain, so a few house rules here conflict with their patterns:
    // - implicit return types on components and hooks,
    // - cva variant/helper exports next to components (Fast Refresh boundary),
    // - `_`-prefixed destructured props dropped on purpose,
    // - React Compiler checks (refs read during render for latest-value refs,
    //   module-level mutation) and an intentional effect dependency list.
    // Scoped to the copied files so dbrowser-authored code keeps the full rule set.
    files: [
      'src/renderer/src/components/ui/**/*.{ts,tsx}',
      'src/renderer/src/components/AnimatedHeight.tsx',
      'src/renderer/src/components/MorphIcon.tsx',
      'src/renderer/src/hooks/useCommitOnBlur.ts',
      'src/renderer/src/hooks/useCopyToClipboard.ts',
      'src/renderer/src/hooks/useLocalStorage.ts',
      'src/renderer/src/hooks/useMediaQuery.ts',
      'src/renderer/src/hooks/useResizeDrag.ts',
      'src/renderer/src/lib/color.ts',
      'src/renderer/src/lib/observeResize.ts',
      'src/renderer/src/lib/utils.ts',
      'src/renderer/src/lib/visibleAnimation.ts',
      'src/renderer/src/lib/visibleAnimation.test.ts',
      'src/renderer/src/lib/windowControlsOverlay.ts'
    ],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      'react-refresh/only-export-components': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }
      ],
      'react-hooks/refs': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/exhaustive-deps': 'off'
    }
  },
  eslintConfigPrettier
)
