import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docsSidebar: [
    'index',
    'getting-started',
    'architecture',
    'versions',
    {
      type: 'category',
      label: 'Platform APIs',
      collapsed: false,
      items: [
        'platform/bootstrap-config',
        'platform/http',
        'platform/errors-paging',
        'platform/sql',
        'platform/cache',
        'platform/events',
        'platform/identity',
        'platform/health-grpc',
      ],
    },
    {
      type: 'category',
      label: 'Foundation packages',
      collapsed: true,
      items: [
        'foundation/package-catalogue',
        'foundation/search-storage-security',
        'foundation/observability-testing',
      ],
    },
    {
      type: 'category',
      label: 'Guides',
      collapsed: true,
      items: [
        'guides/service-integration',
        'guides/composition-root',
        'guides/testing',
        'guides/extension-points',
        'guides/operations',
      ],
    },
    {
      type: 'category',
      label: 'Reference',
      collapsed: true,
      items: [
        'reference/public-api',
        'reference/generated-api',
      ],
    },
    {
      type: 'category',
      label: 'Next-gen SDK (dev-next)',
      collapsed: true,
      link: {type: 'doc', id: 'next/index'},
      items: [
        'next/principles',
        'next/roadmap',
        'next/logging',
        'next/migrate-zap-to-slog',
        'next/enforcement-kit',
        'next/public-api',
        'next/quickstart',
        'next/stack',
        'next/response-styles',
        'next/platform-homes',
        'next/list-endpoints',
        'next/openapi',
        {
          type: 'category',
          label: 'Decisions',
          items: [
            'next/decisions/slog-logging-api',
            'next/decisions/semver-distribution',
            'next/decisions/enforcement-kit',
            'next/decisions/stack',
            'next/decisions/existing-message-contracts',
            'next/decisions/existing-list-contracts',
            'next/decisions/nested-driver-modules',
          ],
        },
      ],
    },
    'troubleshooting',
    'release-notes',
    'contributing',
  ],
};

export default sidebars;
