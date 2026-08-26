import { MemoryStore } from "../src/store";
import { runStoreContract } from "./store-contract";

runStoreContract("memory", () => new MemoryStore());
