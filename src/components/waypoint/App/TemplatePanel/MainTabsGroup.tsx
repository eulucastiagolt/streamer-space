import React from 'react';

import { CodeOutlined, DataObjectOutlined, EditOutlined, PreviewOutlined } from '@mui/icons-material';
import { Tab, Tabs, Tooltip } from '@mui/material';

import { setSelectedMainTab, useSelectedMainTab } from '../../documents/editor/EditorContext';

export default function MainTabsGroup() {
  const selectedMainTab = useSelectedMainTab();
  const handleChange = (_: unknown, v: unknown) => {
    switch (v) {
      case 'json':
      case 'preview':
      case 'editor':
      case 'html':
        setSelectedMainTab(v);
        return;
      default:
        setSelectedMainTab('editor');
    }
  };

  return (
    <Tabs value={selectedMainTab} onChange={handleChange}>
      <Tab value="editor" aria-label="Editar" label={<Tooltip title="Editar">
            <EditOutlined fontSize="small" />
          </Tooltip>
        }
      />
      <Tab value="preview" aria-label="Prévia" label={<Tooltip title="Prévia">
            <PreviewOutlined fontSize="small" />
          </Tooltip>
        }
      />
      <Tab value="html" aria-label="Ver HTML" label={<Tooltip title="Ver HTML">
            <CodeOutlined fontSize="small" />
          </Tooltip>
        }
      />
      <Tab value="json" aria-label="Ver JSON" label={<Tooltip title="Ver JSON">
            <DataObjectOutlined fontSize="small" />
          </Tooltip>
        }
      />
    </Tabs>
  );
}
