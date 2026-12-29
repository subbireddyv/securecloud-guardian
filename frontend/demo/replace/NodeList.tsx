import type { ComponentProps } from "react";

import { NodeList as RealNodeList } from "../../src/components/NodeList";
import { NodeControls } from "../NodeControls";

export function NodeList(props: ComponentProps<typeof RealNodeList>) {
  return (
    <>
      <RealNodeList {...props} />
      <NodeControls />
    </>
  );
}
