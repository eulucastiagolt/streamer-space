import React from 'react';

import { Box, Drawer, Tab, Tabs } from '@mui/material';

import { setSidebarTab, useInspectorDrawerOpen, useSelectedSidebarTab } from '../../documents/editor/EditorContext';

import ToggleInspectorPanelButton from './ToggleInspectorPanelButton';
import ConfigurationPanel from './ConfigurationPanel';
import StylesPanel from './StylesPanel';

export const INSPECTOR_DRAWER_WIDTH = 320;

export default function InspectorDrawer({ settings }: { settings: React.ReactNode }) {
  const selectedSidebarTab = useSelectedSidebarTab();
  const inspectorDrawerOpen = useInspectorDrawerOpen();

  const renderCurrentSidebarPanel = () => {
    switch (selectedSidebarTab) {
      case 'block-configuration':
        return <ConfigurationPanel />;
      case 'styles':
        return <StylesPanel />;
    }
  };

  return (
    <Drawer
      variant="persistent"
      PaperProps={{ sx: { position: 'absolute', width: INSPECTOR_DRAWER_WIDTH, maxWidth: '100%' } }}
      anchor="right"
      open={inspectorDrawerOpen}
      sx={{
        width: inspectorDrawerOpen ? INSPECTOR_DRAWER_WIDTH : 0,
      }}
    >
      <Box sx={{ flexShrink: 0, height: 49, borderBottom: 1, borderColor: 'divider' }}>
        <Box px={0.5} alignItems="center" display="flex" justifyContent="space-between">
          <Tabs value={selectedSidebarTab} onChange={(_, v) => setSidebarTab(v)}>
            <Tab value="email" label="E-mail" />
            <Tab value="styles" label="Estilos" />
            <Tab value="block-configuration" label="Bloco" />
          </Tabs><ToggleInspectorPanelButton />
        </Box>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <div hidden={selectedSidebarTab !== 'email'}>{settings}</div>
        {renderCurrentSidebarPanel()}
      </Box>
    </Drawer>
  );
}
