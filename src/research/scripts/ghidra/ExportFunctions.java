// Headless Ghidra script. args: <mode> <out>
//   bounds <file>              -> every function: entry<TAB>min<TAB>max (hex, true VAs)
//   asm    <dir> <va,va,...>   -> <dir>/ghidra-full-<entry>.asm per function, objdump-like
//                                 lines "  <addr>:\t<bytes>\t<text>" over the WHOLE min..max span: bytes inside the span but
//                                 outside the Ghidra body (unresolved jump-table case blocks, padding) are
//                                 disassembled in-memory (never saved: -readOnly) and counted as gapfill=N
import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.address.*;
import ghidra.app.cmd.disassemble.DisassembleCommand;
import java.io.*;
public class ExportFunctions extends GhidraScript {
  public void run() throws Exception {
    String[] a = getScriptArgs();
    FunctionManager fm = currentProgram.getFunctionManager();
    if (a[0].equals("bounds")) {
      PrintWriter w = new PrintWriter(new FileWriter(a[1]));
      for (Function f : fm.getFunctions(true))
        w.println(f.getEntryPoint()+"\t"+f.getBody().getMinAddress()+"\t"+f.getBody().getMaxAddress());
      w.close(); return;
    }
    for (String s : a[2].split(",")) {
      Function f = fm.getFunctionAt(toAddr(Long.parseLong(s.replace("0x",""),16)));
      if (f == null) { println("NOFUNC "+s); continue; }
      PrintWriter w = new PrintWriter(new FileWriter(a[1]+"/ghidra-full-"+f.getEntryPoint().toString().replaceFirst("^0+","")+".asm"));
      AddressSet span = new AddressSet(f.getBody().getMinAddress(), f.getBody().getMaxAddress());
      AddressSet gap = span.subtract(f.getBody());
      long gapBytes = gap.getNumAddresses();
      if (gapBytes > 0) {
        int tx = currentProgram.startTransaction("gapfill");
        new DisassembleCommand(gap, span, false).applyTo(currentProgram, monitor);
        currentProgram.endTransaction(tx, false);
      }
      w.println("; Ghidra full-function export (pinned exe) "+f.getName()+" body "+f.getBody().getMinAddress()+".."+f.getBody().getMaxAddress()+" ("+f.getBody().getNumAddresses()+" bytes; ranges="+f.getBody().getNumAddressRanges()+"; gapfill="+gapBytes+")");
      for (Instruction i : currentProgram.getListing().getInstructions(span, true)) {
        StringBuilder b = new StringBuilder();
        for (byte x : i.getBytes()) b.append(String.format("%02x ", x & 0xff));
        w.println("  "+i.getAddress().toString().replaceFirst("^0+","")+":\t"+b.toString().trim()+"\t"+i);
      }
      w.close();
    }
  }
}
