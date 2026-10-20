import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out', 'src/renderer/src/routeTree.gen.ts'] },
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
    //   module-level mutation, an initial read after subscribing in an effect)
    //   and an intentional effect dependency list.
    // Scoped to the copied files so dbrowser-authored code keeps the full rule set.
    files: [
      'src/renderer/src/components/ui/**/*.{ts,tsx}',
      'src/renderer/src/components/AnimatedHeight.tsx',
      'src/renderer/src/components/MorphIcon.tsx',
      'src/renderer/src/components/AppSidebarLayout.tsx',
      'src/renderer/src/components/CommandBlock.tsx',
      'src/renderer/src/components/CommandPaletteContent.tsx',
      'src/renderer/src/components/CommandPaletteResults.tsx',
      'src/renderer/src/components/PanelLayoutControls.tsx',
      'src/renderer/src/components/WorkspaceBreadcrumb.tsx',
      'src/renderer/src/components/WorkspacePageContainer.tsx',
      'src/renderer/src/components/WorkspacePageHeader.tsx',
      'src/renderer/src/components/pullRequest/PullRequestListEmptyState.tsx',
      'src/renderer/src/components/pullRequest/PullRequestGhosts.tsx',
      'src/renderer/src/components/pullRequest/PullRequestListFilters.tsx',
      'src/renderer/src/components/pullRequest/PullRequestListRow.tsx',
      'src/renderer/src/components/pullRequest/PullRequestRow.tsx',
      'src/renderer/src/components/pullRequest/PullRequestsUnavailableState.tsx',
      'src/renderer/src/components/pullRequest/pullRequestIcons.tsx',
      'src/renderer/src/components/pullRequest/pullRequestPresentation.tsx',
      'src/renderer/src/components/settings/SettingsGroup.tsx',
      'src/renderer/src/components/sidebar/**/*.{ts,tsx}',
      'src/renderer/src/commandPaletteBus.ts',
      'src/renderer/src/router.ts',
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
      'react-hooks/exhaustive-deps': 'off',
      'react-hooks/set-state-in-effect': 'off'
    }
  },
  {
    // File routes export their `Route` object next to the route component;
    // the router plugin splits the component out and owns its hot reload.
    files: ['src/renderer/src/routes/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': 'off'
    }
  },
  eslintConfigPrettier
)
