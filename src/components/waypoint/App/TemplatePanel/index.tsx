import React from 'react';

import { MonitorOutlined, PhoneIphoneOutlined } from '@mui/icons-material';
import { Box, Stack, type SxProps, ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material';


import EditorBlock from '../../documents/editor/EditorBlock';
import {
  setSelectedScreenSize,

  useSelectedMainTab,
  useSelectedScreenSize,
} from '../../documents/editor/EditorContext';
import ToggleInspectorPanelButton from '../InspectorDrawer/ToggleInspectorPanelButton';
import ToggleSamplesPanelButton from '../SamplesDrawer/ToggleSamplesPanelButton';

import DownloadJson from './DownloadJson';
import HtmlPanel from './HtmlPanel';
import ImportJson from './ImportJson';
import JsonPanel from './JsonPanel';
import MainTabsGroup from './MainTabsGroup';
import ShareButton from './ShareButton';

export default function TemplatePanel({ html, actions }: { html: string; actions: React.ReactNode }) {
  const selectedMainTab = useSelectedMainTab();
  const selectedScreenSize = useSelectedScreenSize();

  let mainBoxSx: SxProps = {
    height: '100%',
  };
  if (selectedScreenSize === 'mobile') {
    mainBoxSx = {
      ...mainBoxSx,
      margin: '32px auto',
      width: 'min(370px, 100%)',
      height: 800,
      boxShadow:
        'rgba(33, 36, 67, 0.04) 0px 10px 20px, rgba(33, 36, 67, 0.04) 0px 2px 6px, rgba(33, 36, 67, 0.04) 0px 0px 1px',
    };
  }

  const handleScreenSizeChange = (_: unknown, value: unknown) => {
    switch (value) {
      case 'mobile':
      case 'desktop':
        setSelectedScreenSize(value);
        return;
      default:
        setSelectedScreenSize('desktop');
    }
  };

  const renderMainPanel = () => {
    switch (selectedMainTab) {
      case 'editor':
        return (
          <Box sx={mainBoxSx}>
            <EditorBlock id="root" />
          </Box>
        );
      case 'preview':
        return (
          <Box sx={mainBoxSx}>
            <iframe title="Prévia do e-mail" sandbox="" srcDoc={html} style={{ width: '100%', height: '100%', border: 0 }} />
          </Box>
        );
      case 'html':
        return <HtmlPanel code={html} />;
      case 'json':
        return <JsonPanel />;
    }
  };

  return (
    <>
      <Stack
        sx={{
          height: 49, flexShrink: 0, containerType: 'inline-size',
          borderBottom: 1,
          borderColor: 'divider',
          backgroundColor: 'background.paper',
          position: 'sticky',
          top: 0,
          zIndex: 'appBar',
          px: 0.5,
        }}
        direction="row"
        justifyContent="space-between"
        alignItems="center"
      >
        <ToggleSamplesPanelButton />
        <Stack px={0.5} direction="row" gap={0.5} flex={1} minWidth={0} sx={{ overflowX: "auto", overflowY: "hidden", scrollbarWidth: "none" }} justifyContent="space-between" alignItems="center">
          <Stack direction="row" spacing={0.25} flexShrink={0}>
            <MainTabsGroup />
          </Stack>
          {actions}
          <Stack direction="row" spacing={0.25} flexShrink={0}>
            <DownloadJson />
            <ImportJson />
            <ToggleButtonGroup value={selectedScreenSize} exclusive size="small" onChange={handleScreenSizeChange}>
              <ToggleButton aria-label="Computador" value="desktop">
                <Tooltip title="Computador">
                  <MonitorOutlined fontSize="small" />
                </Tooltip>
              </ToggleButton>
              <ToggleButton aria-label="Celular" value="mobile">
                <Tooltip title="Celular">
                  <PhoneIphoneOutlined fontSize="small" />
                </Tooltip>
              </ToggleButton>
            </ToggleButtonGroup>
            <ShareButton />
          </Stack>
        </Stack>
        <ToggleInspectorPanelButton />
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', minWidth: 0 }}>{renderMainPanel()}</Box>
    </>
  );
}
