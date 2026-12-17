import React, { Fragment } from 'react';

import { type TEditorBlock } from '../../../editor/core';
import { useDocument, setSelectedBlockId } from '../../../editor/EditorContext';
import EditorBlock from '../../../editor/EditorBlock';

import AddBlockButton from './AddBlockMenu';

export type EditorChildrenChange = {
  blockId: string;
  block: TEditorBlock;
  childrenIds: string[];
};

function generateId() {
  return `block-${crypto.randomUUID()}`;
}

export type EditorChildrenIdsProps = {
  childrenIds: string[] | null | undefined;
  onChange: (val: EditorChildrenChange) => void;
};
export default function EditorChildrenIds({ childrenIds, onChange }: EditorChildrenIdsProps) {
  const document = useDocument();
  const appendBlock = (block: TEditorBlock) => {
    const blockId = generateId();
    return onChange({
      blockId,
      block,
      childrenIds: [...(childrenIds || []), blockId],
    });
  };

  const insertBlock = (block: TEditorBlock, index: number) => {
    const blockId = generateId();
    const newChildrenIds = [...(childrenIds || [])];
    newChildrenIds.splice(index, 0, blockId);
    return onChange({
      blockId,
      block,
      childrenIds: newChildrenIds,
    });
  };

  if (!childrenIds || childrenIds.length === 0) {
    return <AddBlockButton placeholder onSelect={appendBlock} />;
  }

  return (
    <>
      {childrenIds.map((childId, i) => (
        <Fragment key={childId}>
          <AddBlockButton onSelect={(block) => insertBlock(block, i)} />
          <div draggable onDragStart={event => {
            event.stopPropagation();
            event.dataTransfer.setData('application/x-waypoint-block', childId);
            event.dataTransfer.effectAllowed = 'move';
          }} onDragOver={event => {
            if (event.dataTransfer.types.includes('application/x-waypoint-block')) event.preventDefault();
          }} onDrop={event => {
            const id = event.dataTransfer.getData('application/x-waypoint-block');
            if (!childrenIds.includes(id) || id === childId) return;
            event.preventDefault();
            event.stopPropagation();
            const next = childrenIds.filter(value => value !== id);
            next.splice(i, 0, id);
            onChange({ blockId: id, block: document[id], childrenIds: next });
            setSelectedBlockId(id);
          }}>
            <EditorBlock id={childId} />
          </div>
        </Fragment>
      ))}
      <AddBlockButton onSelect={appendBlock} />
    </>
  );
}
