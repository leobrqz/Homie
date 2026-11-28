package com.ourhome.household;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  protected void onCreate(Bundle savedInstanceState) {
    registerPlugin(OurHomeApiPlugin.class);
    registerPlugin(OurHomeUpdatePlugin.class);
    super.onCreate(savedInstanceState);
  }
}
