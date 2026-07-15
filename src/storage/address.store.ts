import { getAddress, isAddress } from "ethers";

/**
 * In-memory store for watched wallet addresses.
 * Provides a single source of truth shared by blockchain and Telegram services.
 */
export class AddressStore {
  private readonly addresses: Set<string>;

  public constructor(initialAddresses: readonly string[]) {
    this.addresses = new Set(
      initialAddresses.map((address: string): string =>
        getAddress(address).toLowerCase()
      )
    );
  }

  public list(): readonly string[] {
    return Array.from(this.addresses).map((address: string): string =>
      getAddress(address)
    );
  }

  public has(address: string): boolean {
    if (!isAddress(address)) {
      return false;
    }
    return this.addresses.has(getAddress(address).toLowerCase());
  }

  public add(address: string): boolean {
    if (!isAddress(address)) {
      throw new Error(`Invalid EVM address: ${address}`);
    }
    const normalized: string = getAddress(address).toLowerCase();
    if (this.addresses.has(normalized)) {
      return false;
    }
    this.addresses.add(normalized);
    return true;
  }

  public remove(address: string): boolean {
    if (!isAddress(address)) {
      throw new Error(`Invalid EVM address: ${address}`);
    }
    return this.addresses.delete(getAddress(address).toLowerCase());
  }

  public size(): number {
    return this.addresses.size;
  }

  public matches(from: string | null, to: string | null): string | null {
    if (from !== null && this.has(from)) {
      return getAddress(from);
    }
    if (to !== null && this.has(to)) {
      return getAddress(to);
    }
    return null;
  }
}
